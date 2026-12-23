# arr's R kernel: runs notebook cells, scripts and the console, and answers the editor and
# the table viewer. It lives in its own environment, `.arr`, attached to the search path,
# so students' code and `ls()` never see it.
#
# Rich output goes to the page as marker lines on stdout: "\x02ARR <kind> <json>\x03".
# Everything else (print output, messages, warnings) streams as ordinary text.

local({
  arr <- new.env()

  # ------------------------------------------------------------------ JSON (no packages needed)

  esc <- function(s) {
    s <- enc2utf8(as.character(s))
    s <- gsub("\\", "\\\\", s, fixed = TRUE)
    s <- gsub("\"", "\\\"", s, fixed = TRUE)
    s <- gsub("\n", "\\n", s, fixed = TRUE)
    s <- gsub("\r", "\\r", s, fixed = TRUE)
    s <- gsub("\t", "\\t", s, fixed = TRUE)
    s <- gsub("[\001-\037]", " ", s)
    paste0("\"", s, "\"")
  }
  # I(x) means "always an array", even with one element.
  json <- function(x) {
    if (is.null(x)) return("null")
    asis <- inherits(x, "AsIs")
    if (asis) x <- unclass(x)
    if (is.list(x)) {
      parts <- vapply(x, json, "")
      nm <- names(x)
      if (!asis && !is.null(nm)) return(if (length(x)) paste0("{", paste0(esc(nm), ":", parts, collapse = ","), "}") else "{}")
      return(paste0("[", paste(parts, collapse = ","), "]"))
    }
    if (is.factor(x)) x <- as.character(x)
    if (inherits(x, c("Date", "POSIXt"))) x <- format(x)
    if (is.logical(x)) v <- ifelse(is.na(x), "null", ifelse(x, "true", "false"))
    else if (is.numeric(x)) v <- ifelse(is.na(x) | !is.finite(x), "null", format(x, digits = 15, scientific = FALSE, trim = TRUE))
    else v <- ifelse(is.na(x), "null", esc(x))
    if (length(v) == 1 && !asis) v else paste0("[", paste(v, collapse = ","), "]")
  }
  arr$json <- json
  emit <- function(kind, payload) {
    flush(stdout())
    cat("\002ARR ", kind, " ", json(payload), "\003\n", sep = "")
    flush(stdout())
  }
  arr$emit <- emit

  # ------------------------------------------------------------------ where code runs

  arr$envs <- new.env()
  arr$env_for <- function(nb) {
    if (is.null(nb) || !nzchar(nb)) return(globalenv())
    if (is.null(arr$envs[[nb]])) arr$envs[[nb]] <- new.env(parent = globalenv())
    arr$envs[[nb]]
  }
  arr$restart <- function(nb) {
    if (!is.null(arr$envs[[nb]])) rm(list = nb, envir = arr$envs)
    invisible(TRUE)
  }

  # ------------------------------------------------------------------ rich display

  html_escape <- function(s) {
    s <- gsub("&", "&amp;", s, fixed = TRUE)
    s <- gsub("<", "&lt;", s, fixed = TRUE)
    gsub(">", "&gt;", s, fixed = TRUE)
  }
  cell_text <- function(v) {
    if (inherits(v, c("Date", "POSIXt", "difftime"))) return(ifelse(is.na(v), NA, format(v)))
    if (is.list(v)) return(vapply(v, function(e) paste(format(e), collapse = ", "), ""))
    if (is.numeric(v)) return(ifelse(is.na(v), NA, format(v, digits = 6, trim = TRUE, drop0trailing = TRUE)))
    out <- as.character(v)
    ifelse(nchar(out) > 500, paste0(substr(out, 1, 500), "\u2026"), out)
  }
  type_label <- function(v) {
    if (is.factor(v)) return("factor")
    if (inherits(v, "Date")) return("date")
    if (inherits(v, "POSIXt")) return("datetime")
    switch(typeof(v), logical = "logical", integer = "integer", double = "double", character = "character", list = "list", class(v)[1])
  }
  `%||%` <- function(a, b) if (is.null(a)) b else a

  frame_html <- function(df, n = 10) {
    rows <- nrow(df); cols <- ncol(df)
    shown <- utils::head(df, n)
    head <- paste0("<th></th>", paste0("<th>", html_escape(names(df)), "<br><small>", vapply(df, type_label, ""), "</small></th>", collapse = ""))
    body <- vapply(seq_len(nrow(shown)), function(i) {
      cells <- vapply(shown, function(col) { x <- cell_text(col[i]); if (is.na(x)) "<td class=\"na\">NA</td>" else paste0("<td>", html_escape(x), "</td>") }, "")
      paste0("<tr><th>", html_escape(rownames(shown)[i]), "</th>", paste(cells, collapse = ""), "</tr>")
    }, "")
    more <- if (rows > n) sprintf("<p class=\"more\">%s rows \u00d7 %s columns (showing the first %s)</p>", format(rows, big.mark = ","), cols, n)
            else sprintf("<p class=\"more\">%s rows \u00d7 %s columns</p>", rows, cols)
    paste0("<table class=\"dataframe\"><thead><tr>", head, "</tr></thead><tbody>", paste(body, collapse = ""), "</tbody></table>", more)
  }

  # Shows a value the way a notebook should: tables as tables, plots on the plot device,
  # everything else as R prints it.
  arr$display <- function(value, name = NULL) {
    if (inherits(value, c("ggplot", "trellis", "recordedplot"))) { print(value); return(invisible()) }
    if (inherits(value, "htmlwidget")) {
      emit("display", list(data = list(`text/plain` = "An interactive chart (htmlwidget). Save it with htmlwidgets::saveWidget() to open it in the browser.")))
      return(invisible())
    }
    if (is.data.frame(value) || (is.matrix(value) && length(dim(value)) == 2)) {
      df <- as.data.frame(value, stringsAsFactors = FALSE)
      plain <- paste(utils::capture.output(print(utils::head(value, 10))), collapse = "\n")
      emit("result", list(data = list(`text/html` = frame_html(df), `text/plain` = plain),
                          metadata = list(arr = list(rows = nrow(df), cols = ncol(df)))))
      return(invisible())
    }
    out <- utils::capture.output(print(value))
    if (length(out)) emit("result", list(data = list(`text/plain` = paste(out, collapse = "\n"))))
    invisible()
  }

  # ------------------------------------------------------------------ errors in plain English

  arr$hint <- function(msg, call = "", env = globalenv()) tryCatch(arr$hint_for(msg, call, env), error = function(e) NULL)

  report <- function(e, in_cell) {
    msg <- conditionMessage(e)
    call <- conditionCall(e)
    # An error in the student's own top-level code: R names arr's eval() as the call.
    if (!is.null(call) && identical(call[[1]], quote(eval))) call <- NULL
    where <- if (!is.null(call)) paste0("Error in ", paste(deparse(call, nlines = 1), collapse = ""), " : ") else "Error: "
    cat(where, msg, "\n", sep = "", file = stderr())
    emit("error", list(ename = class(e)[1], evalue = msg))
    hint <- arr$hint(msg, if (is.null(call)) "" else paste(deparse(call, nlines = 1), collapse = ""), arr$current_env)
    if (!is.null(hint)) {
      if (in_cell) emit("display", list(data = list(`text/markdown` = hint, `text/plain` = hint), metadata = list(arr = "hint")))
      else cat("\033[36m\033[1mHint:\033[22m ", gsub("`([^`]*)`", "\033[1m\\1\033[22m", hint), "\033[0m\n", sep = "", file = stderr())
    }
  }

  show_warnings <- function(ws, in_cell) {
    if (!length(ws)) return()
    for (w in utils::head(ws, 10)) {
      call <- conditionCall(w)
      cat("Warning", if (!is.null(call)) paste0(" in ", paste(deparse(call, nlines = 1), collapse = "")), ": ", conditionMessage(w), "\n", sep = "", file = stderr())
      hint <- arr$hint(conditionMessage(w), "", arr$current_env)
      if (!is.null(hint)) {
        if (in_cell) emit("display", list(data = list(`text/markdown` = hint, `text/plain` = hint), metadata = list(arr = "hint")))
        else cat("\033[36mHint: ", hint, "\033[0m\n", sep = "", file = stderr())
      }
    }
    if (length(ws) > 10) cat("There were", length(ws), "warnings (showing the first 10).\n", file = stderr())
  }

  # Runs every top-level expression in `exprs`, printing visible results.
  run_exprs <- function(exprs, env, in_cell, display_last = in_cell) {
    arr$current_env <- env
    warnings <- list()
    ok <- TRUE
    n <- length(exprs)
    for (i in seq_len(n)) {
      res <- withCallingHandlers(
        tryCatch(withVisible(eval(exprs[[i]], env)), error = function(e) { report(e, in_cell); ok <<- FALSE; NULL }),
        warning = function(w) { warnings[[length(warnings) + 1]] <<- w; invokeRestart("muffleWarning") },
        message = function(m) { cat(conditionMessage(m), file = stderr()); invokeRestart("muffleMessage") }
      )
      if (!ok) break
      if (!is.null(res) && res$visible) {
        tryCatch(
          if (in_cell) arr$display(res$value) else print(res$value),
          error = function(e) { report(e, in_cell); ok <<- FALSE }
        )
      }
      cat("\002ARR flush {}\003\n")
      if (!ok) break
    }
    show_warnings(warnings, in_cell)
    ok
  }

  parse_or_report <- function(text, srcfile, in_cell) {
    tryCatch(parse(text = text, keep.source = TRUE, srcfile = srcfile), error = function(e) {
      msg <- conditionMessage(e)
      cat("Error: ", sub("^<text>:", "line ", msg), "\n", sep = "", file = stderr())
      emit("error", list(ename = "SyntaxError", evalue = msg))
      hint <- arr$hint(msg, "", globalenv())
      if (!is.null(hint)) {
        if (in_cell) emit("display", list(data = list(`text/markdown` = hint, `text/plain` = hint), metadata = list(arr = "hint")))
        else cat("\033[36m\033[1mHint:\033[22m ", hint, "\033[0m\n", sep = "", file = stderr())
      }
      NULL
    })
  }

  with_dir <- function(dir, code) {
    old <- getwd()
    if (nzchar(dir) && dir.exists(dir)) setwd(dir)
    on.exit(tryCatch(setwd(old), error = function(e) NULL))
    code
  }

  arr$run_cell <- function(nb, file) {
    code <- paste(readLines(file, warn = FALSE, encoding = "UTF-8"), collapse = "\n")
    env <- arr$env_for(nb)
    started <- NULL
    if (grepl("^\\s*%%time\\b", code)) { code <- sub("^\\s*%%time[^\n]*\n?", "", code); started <- proc.time() }
    ok <- with_dir(dirname(nb), {
      exprs <- parse_or_report(code, srcfilecopy(basename(nb), strsplit(code, "\n")[[1]]), TRUE)
      if (is.null(exprs)) FALSE else run_exprs(exprs, env, TRUE)
    })
    if (!is.null(started)) cat(sprintf("Wall time: %.1f ms\n", (proc.time() - started)[["elapsed"]] * 1000))
    emit("done", list(ok = ok))
    invisible(ok)
  }

  arr$run_check <- function(nb, file) {
    env <- arr$envs[[nb]]
    if (is.null(env)) { emit("check", list(ok = FALSE, message = "Run your code first, then press Check.")); return(invisible()) }
    code <- paste(readLines(file, warn = FALSE, encoding = "UTF-8"), collapse = "\n")
    check_env <- new.env(parent = env)
    res <- with_dir(dirname(nb), tryCatch({
      eval(parse(text = code), check_env)
      list(ok = TRUE, message = "")
    }, error = function(e) {
      msg <- conditionMessage(e)
      m <- regmatches(msg, regexec("object '([^']+)' not found", msg))[[1]]
      if (length(m) == 2) list(ok = FALSE, message = sprintf("There's no variable called `%s` yet. Store your answer in `%s` and run the cell.", m[2], m[2]))
      else list(ok = FALSE, message = if (nzchar(msg)) msg else "Not quite yet. Check your answer and try again.")
    }))
    emit("check", res)
    invisible()
  }

  arr$run_script <- function(path, args = character()) {
    arr$args <- args
    code <- paste(readLines(path, warn = FALSE, encoding = "UTF-8"), collapse = "\n")
    env <- new.env(parent = globalenv())
    ok <- with_dir(dirname(path), {
      exprs <- parse_or_report(code, srcfilecopy(path, strsplit(code, "\n")[[1]]), FALSE)
      if (is.null(exprs)) FALSE else run_exprs(exprs, env, FALSE)
    })
    emit("done", list(ok = ok))
    invisible(ok)
  }

  arr$run_code <- function(file) {
    code <- paste(readLines(file, warn = FALSE, encoding = "UTF-8"), collapse = "\n")
    exprs <- parse_or_report(code, srcfilecopy("<code>", strsplit(code, "\n")[[1]]), FALSE)
    ok <- if (is.null(exprs)) FALSE else run_exprs(exprs, globalenv(), FALSE)
    emit("done", list(ok = ok))
    invisible(ok)
  }

  arr$run_code_text <- function(code) {
    exprs <- parse_or_report(code, srcfilecopy("<code>", strsplit(code, "\n")[[1]]), FALSE)
    ok <- if (is.null(exprs)) FALSE else run_exprs(exprs, globalenv(), FALSE)
    emit("done", list(ok = ok))
    invisible(ok)
  }

  # Help pages (?mean) and file.show() print their text; a browser has no pager program.
  arr$pager <- function(files, header = "", title = "", delete.file = FALSE) {
    for (f in files) {
      txt <- tryCatch(readLines(f, warn = FALSE), error = function(e) character())
      cat(gsub(".\b", "", txt), sep = "\n")
      if (isTRUE(delete.file)) unlink(f)
    }
    invisible()
  }

  # In the console, R prints the error itself; this adds the hint after it.
  arr$console_error <- function() {
    msg <- sub("^Error[^:]*: ", "", trimws(geterrmessage()))
    msg <- sub("^\\s*", "", msg)
    hint <- arr$hint(msg, "", globalenv())
    if (!is.null(hint)) cat("\033[36m\033[1mHint:\033[22m ", gsub("`([^`]*)`", "\033[1m\\1\033[22m", hint), "\033[0m\n", sep = "", file = stderr())
  }

  # ------------------------------------------------------------------ variables

  arr$variables <- function(nb) {
    env <- arr$env_for(nb)
    names <- sort(ls(env))
    out <- lapply(names, function(n) {
      v <- tryCatch(get(n, envir = env), error = function(e) NULL)
      if (is.function(v)) return(NULL)
      size <- if (!is.null(dim(v))) paste(dim(v), collapse = " \u00d7 ") else as.character(length(v))
      preview <- tryCatch(paste(utils::capture.output(utils::str(v, max.level = 1, give.attr = FALSE, vec.len = 3))[1:2], collapse = " "), error = function(e) "?")
      preview <- gsub("\\s+", " ", sub("NA$", "", preview))
      list(name = n, type = class(v)[1], size = size, value = substr(preview, 1, 160),
           table = is.data.frame(v) || (is.matrix(v) && length(dim(v)) == 2))
    })
    json(I(Filter(Negate(is.null), out)))
  }

  # ------------------------------------------------------------------ table viewer

  file_frames <- new.env()
  read_any <- function(path, sheet = NULL) {
    info <- file.info(path)
    key <- paste(path, sheet %||% "")
    hit <- file_frames[[key]]
    if (!is.null(hit) && identical(hit$mtime, info$mtime)) return(hit)
    ext <- tolower(tools::file_ext(path))
    sheets <- NULL
    df <- switch(ext,
      tsv = utils::read.delim(path, check.names = FALSE, stringsAsFactors = FALSE),
      rds = as.data.frame(readRDS(path)),
      xlsx = , xls = {
        if (!requireNamespace("readxl", quietly = TRUE)) stop("Reading Excel files needs the readxl package. Run install.packages(\"readxl\") once.")
        sheets <- readxl::excel_sheets(path)
        as.data.frame(readxl::read_excel(path, sheet = if (!is.null(sheet) && sheet %in% sheets) sheet else 1))
      },
      parquet = , feather = , arrow = {
        if (!requireNamespace("nanoparquet", quietly = TRUE)) stop("Reading Parquet files needs the nanoparquet package. Run install.packages(\"nanoparquet\") once.")
        as.data.frame(nanoparquet::read_parquet(path))
      },
      json = {
        if (!requireNamespace("jsonlite", quietly = TRUE)) stop("Reading JSON files needs the jsonlite package.")
        as.data.frame(jsonlite::fromJSON(path, flatten = TRUE))
      },
      utils::read.csv(path, check.names = FALSE, stringsAsFactors = FALSE)
    )
    hit <- list(mtime = info$mtime, df = df, sheets = sheets)
    file_frames[[key]] <- hit
    hit
  }
  frame_of <- function(spec) {
    if (!is.null(spec$file)) return(read_any(spec$file, spec$sheet))
    env <- arr$env_for(spec$nb)
    if (!exists(spec$name, envir = env)) stop(sprintf("`%s` doesn't exist any more. Run the notebook again.", spec$name))
    list(df = as.data.frame(get(spec$name, envir = env), stringsAsFactors = FALSE), sheets = NULL)
  }

  arr$frame_page <- function(file, nb, name, sheet, offset, limit, sort, desc, query) {
    spec <- list(file = if (nzchar(file)) file, nb = nb, name = name, sheet = if (nzchar(sheet)) sheet)
    got <- tryCatch(frame_of(spec), error = function(e) e)
    if (inherits(got, "error")) return(json(list(error = conditionMessage(got))))
    df <- got$df
    total <- nrow(df)
    view <- seq_len(total)
    if (nzchar(query)) {
      hit <- Reduce(`|`, lapply(df, function(col) grepl(query, as.character(col), fixed = TRUE, ignore.case = FALSE) |
                                                  grepl(tolower(query), tolower(as.character(col)), fixed = TRUE)), FALSE)
      view <- view[hit[view]]
    }
    if (nzchar(sort) && sort %in% names(df)) {
      col <- df[[sort]][view]
      view <- view[order(if (is.list(col)) as.character(col) else col, decreasing = isTRUE(desc), na.last = TRUE, method = "radix")]
    }
    page <- view[seq_len(min(limit, max(0, length(view) - offset))) + offset]
    rows <- lapply(page, function(i) lapply(df, function(col) { x <- cell_text(col[i]); if (is.na(x)) NULL else x }))
    rows <- lapply(rows, function(r) unname(r))
    rn <- attr(df, "row.names")
    show_index <- is.character(rn)
    json(list(
      columns = I(names(df)), dtypes = I(vapply(df, type_label, "")),
      index = I(if (show_index) rn[page] else as.character(page)),
      indexName = if (show_index) "" else NULL,
      rows = I(rows), total = total, matching = length(view), offset = offset,
      sheets = if (!is.null(got$sheets)) I(got$sheets)
    ))
  }

  arr$frame_column <- function(file, nb, name, sheet, column) {
    spec <- list(file = if (nzchar(file)) file, nb = nb, name = name, sheet = if (nzchar(sheet)) sheet)
    df <- frame_of(spec)$df
    s <- df[[column]]
    out <- list(dtype = type_label(s), count = sum(!is.na(s)), missing = sum(is.na(s)), unique = length(unique(s[!is.na(s)])))
    if (is.numeric(s)) {
      q <- stats::quantile(s, c(.25, .5, .75), na.rm = TRUE, names = FALSE)
      vals <- c(mean = mean(s, na.rm = TRUE), std = stats::sd(s, na.rm = TRUE), min = min(s, na.rm = TRUE), `25%` = q[1], `50%` = q[2], `75%` = q[3], max = max(s, na.rm = TRUE))
      out$stats <- as.list(cell_text(vals))
      names(out$stats) <- names(vals)
    } else {
      tab <- utils::head(sort(table(as.character(s)), decreasing = TRUE), 8)
      out$top <- I(lapply(seq_along(tab), function(i) list(names(tab)[i], as.integer(tab[[i]]))))
    }
    json(out)
  }

  # ------------------------------------------------------------------ files

  arr$stat <- function(paths) {
    info <- file.info(paths, extra_cols = FALSE)
    json(list(size = I(ifelse(is.na(info$size), 0, info$size)), dir = I(!is.na(info$isdir) & info$isdir),
              mtime = I(ifelse(is.na(info$mtime), 0, as.numeric(info$mtime) * 1000))))
  }
  arr$scan <- function(dir) {
    files <- list.files(dir, recursive = TRUE, all.files = TRUE, include.dirs = TRUE, full.names = TRUE, no.. = TRUE)
    files <- files[!grepl("/\\.arr(/|$)", files)]
    info <- file.info(files, extra_cols = FALSE)
    json(list(path = I(files), dir = I(info$isdir), size = I(info$size), mtime = I(as.numeric(info$mtime) * 1000)))
  }
  arr$list <- function(dir) {
    files <- list.files(dir, all.files = TRUE, no.. = TRUE)
    info <- file.info(file.path(dir, files), extra_cols = FALSE)
    json(list(name = I(files), dir = I(info$isdir), size = I(info$size), mtime = I(as.numeric(info$mtime) * 1000)))
  }

  # ------------------------------------------------------------------ editor help

  # Completions from R's own completion engine (the one the R console uses for Tab).
  arr$complete <- function(line, col) {
    utils:::.assignLinebuffer(substr(line, 1, col))
    utils:::.assignEnd(col)
    token <- utils:::.guessTokenFromLine()
    utils:::.completeToken()
    found <- utils:::.retrieveCompletions()
    found <- utils::head(found[!grepl("^\\.", found) | startsWith(token, ".")], 300)
    kinds <- vapply(found, function(f) {
      bare <- sub("=$", "", sub("^.*::", "", f))
      if (endsWith(f, "=")) "argument"
      else if (endsWith(f, "::")) "package"
      else if (exists(bare, mode = "function")) "function"
      else if (exists(bare)) "variable"
      else "word"
    }, "")
    json(list(token = token, items = I(found), kinds = I(unname(kinds))))
  }

  help_text <- function(topic, pkg = NULL) {
    h <- tryCatch(if (is.null(pkg)) utils::help(topic, help_type = "text") else utils::help(topic, package = (pkg), help_type = "text"), error = function(e) NULL)
    if (is.null(h) || !length(h)) return(NULL)
    rd <- tryCatch(utils:::.getHelpFile(h[1]), error = function(e) NULL)
    if (is.null(rd)) return(NULL)
    out <- utils::capture.output(tools::Rd2txt(rd, options = list(underline_titles = FALSE, width = 76)))
    out <- gsub("_\b", "", out)
    paste(out, collapse = "\n")
  }
  arr$help <- function(topic) {
    pkg <- NULL
    if (grepl("::", topic, fixed = TRUE)) { parts <- strsplit(topic, ":::?")[[1]]; pkg <- parts[1]; topic <- parts[2] }
    text <- help_text(topic, pkg)
    json(list(text = text))
  }
  # Hover and signature help: how to call a function, and the start of its help page.
  arr$signature <- function(name, nb) {
    env <- arr$env_for(nb)
    pkg <- NULL
    if (grepl("::", name, fixed = TRUE)) { parts <- strsplit(name, ":::?")[[1]]; pkg <- parts[1]; name <- parts[2] }
    f <- tryCatch(if (!is.null(pkg)) getExportedValue(pkg, name) else get(name, envir = env), error = function(e) NULL)
    if (is.null(f)) return(json(list()))
    if (!is.function(f)) {
      return(json(list(kind = "value", text = paste(utils::capture.output(utils::str(f, max.level = 1, vec.len = 4))[1:3], collapse = "\n"))))
    }
    fmls <- formals(args(f) %||% f)
    params <- if (is.null(fmls)) character() else vapply(names(fmls), function(p) {
      # An argument with no default holds R's "missing" marker, which can't be stored in a variable.
      if (identical(fmls[[p]], quote(expr = ))) p else paste0(p, " = ", paste(deparse(fmls[[p]], nlines = 1, width.cutoff = 40), collapse = ""))
    }, "")
    where <- environmentName(environment(f))
    help <- help_text(name, if (nzchar(where) && where != "R_GlobalEnv") where)
    title <- NULL; desc <- NULL
    if (!is.null(help)) {
      lines <- strsplit(help, "\n")[[1]]
      title <- trimws(lines[nzchar(trimws(lines))][1])
      d <- which(lines == "Description:")
      if (length(d)) {
        rest <- lines[(d + 2):min(length(lines), d + 8)]
        stop_at <- which(!nzchar(trimws(rest)))[1]
        desc <- trimws(paste(rest[seq_len(if (is.na(stop_at)) length(rest) else stop_at - 1)], collapse = " "))
      }
    }
    json(list(kind = "function", name = name, params = I(unname(params)), package = where, title = title, description = desc))
  }

  # Syntax problems, so the editor can underline them as you type.
  arr$check_syntax <- function(file) {
    res <- tryCatch({ parse(file = file, keep.source = FALSE); NULL }, error = function(e) conditionMessage(e))
    if (is.null(res)) return(json(I(list())))
    m <- regmatches(res, regexec(":(\\d+):(\\d+): (.*)", res))[[1]]
    if (length(m) == 4) json(I(list(list(line = as.integer(m[2]), col = as.integer(m[3]), message = trimws(strsplit(m[4], "\n")[[1]][1]), hint = arr$hint(res, "", globalenv())))))
    else json(I(list(list(line = 1L, col = 1L, message = res))))
  }

  # Tidies code with styler when it is installed.
  arr$format <- function(file) {
    if (!requireNamespace("styler", quietly = TRUE)) return(json(list(error = "Formatting R code needs the styler package. Run install.packages(\"styler\") once.")))
    out <- tryCatch(paste(styler::style_text(readLines(file, warn = FALSE)), collapse = "\n"), error = function(e) e)
    if (inherits(out, "error")) json(list(error = conditionMessage(out))) else json(list(text = out))
  }

  # ------------------------------------------------------------------ packages

  arr$installed <- function() {
    ip <- utils::installed.packages(fields = "Title")
    json(list(name = I(unname(ip[, "Package"])), version = I(unname(ip[, "Version"])), priority = I(unname(ifelse(is.na(ip[, "Priority"]), "", ip[, "Priority"])))))
  }
  arr$missing_packages <- function(names) {
    names <- unique(names[nzchar(names)])
    json(I(names[!vapply(names, function(n) nzchar(system.file(package = n)), TRUE)]))
  }

  # ------------------------------------------------------------------ Shiny apps
  # The approach follows Posit's shinylive (MIT licence): Shiny's own handlers answer
  # requests that the page passes in, so no web server is needed in the browser.

  arr$shiny_apps <- new.env()

  to_handler <- function(appObj) {
    appObj$onStart()
    shiny:::workerId("")
    shiny:::clearCurrentAppState()
    shiny:::initCurrentAppState(appObj)
    handlers <- shiny:::createAppHandlers(appObj$httpHandler, appObj$serverFuncSource)
    manager <- shiny:::HandlerManager$new()
    manager$addHandler(handlers$http, "/", tail = TRUE)
    manager$addWSHandler(handlers$ws, "/", tail = TRUE)
    manager$createHttpuvApp()
  }

  # Starts an app from a file, a folder or an app object, and tells the page to show it.
  # webR keeps R's nesting limit at 400 to protect the browser's small stack. Shiny's
  # reactive code goes deeper than that, so it gets 1000 (still safe) while it runs.
  deep <- function(env = parent.frame()) {
    old <- options(expressions = 1000)
    do.call(on.exit, list(substitute(options(old), list(old = old)), add = TRUE), envir = env)
  }

  arr$shiny_open <- function(x, name = NULL) {
    deep()
    if (!requireNamespace("shiny", quietly = TRUE)) stop("Shiny apps need the shiny package. Run install.packages(\"shiny\").")
    appObj <- if (inherits(x, "shiny.appobj")) x
      else if (is.character(x) && dir.exists(x)) shiny::as.shiny.appobj(x)
      else if (is.character(x) && basename(x) %in% c("app.R", "ui.R", "server.R")) shiny::as.shiny.appobj(dirname(x))
      else if (is.character(x)) shiny::shinyAppFile(x)
      else stop("runApp() needs an app folder, an app.R file, or a shinyApp() object.")
    if (is.null(name)) name <- paste0("app", format(as.integer(Sys.time()) %% 100000), sample(100:999, 1))
    arr$shiny_apps[[name]] <- list(handler = to_handler(appObj), sockets = list())
    emit("shiny", list(app = name, title = if (is.character(x)) basename(x) else "Shiny app"))
    invisible(name)
  }

  arr$shiny_stop <- function(name) {
    if (!is.null(arr$shiny_apps[[name]])) rm(list = name, envir = arr$shiny_apps)
    invisible()
  }

  # One HTTP request from the app's frame. The body is written to `out`; returns the status and headers.
  arr$shiny_http <- function(name, method, path, query, body_file, out) {
    deep()
    app <- arr$shiny_apps[[name]]
    if (is.null(app)) return(json(list(status = 404L, headers = list(`Content-Type` = "text/plain"))))
    bytes <- if (nzchar(body_file) && file.exists(body_file)) readBin(body_file, "raw", file.info(body_file)$size) else raw()
    con <- rawConnection(bytes, "rb")
    on.exit(close(con))
    input <- list(read = function(l = -1L) readBin(con, "raw", n = if (l < 0) length(bytes) else l),
                  read_lines = function(l = -1L) readLines(con, n = l), rewind = function() seek(con, 0))
    resp <- tryCatch(app$handler$call(list(PATH_INFO = path, REQUEST_METHOD = method, QUERY_STRING = query, rook.input = input)),
                     error = function(e) list(status = 500L, headers = list(`Content-Type` = "text/plain"), body = conditionMessage(e)))
    if (is.null(resp)) resp <- list(status = 404L, headers = list(`Content-Type` = "text/plain"), body = "Not found")
    body <- resp$body
    if (is.list(body) && !is.null(body$file)) body <- readBin(body$file, "raw", file.info(body$file)$size)
    if (is.character(body)) body <- charToRaw(enc2utf8(paste(body, collapse = "\n")))
    if (is.null(body)) body <- raw()
    writeBin(body, out)
    json(list(status = as.integer(resp$status %||% 200L), headers = lapply(resp$headers %||% list(), as.character)))
  }

  ws_send <- function(name, id, type, message) {
    payload <- json(list(app = name, id = id, type = type, message = message))
    webr::eval_js(paste0("Module.webr.channel.write({type: '_arr_shiny_ws', data: ", payload, "})"))
  }

  arr$shiny_ws_open <- function(name, id) {
    deep()
    app <- arr$shiny_apps[[name]]
    if (is.null(app)) return(invisible(FALSE))
    on_message <- NULL; on_close <- NULL
    ws <- list(
      request = list(), req = list(),
      onMessage = function(func) on_message <<- func,
      onClose = function(func) on_close <<- func,
      send = function(msg) ws_send(name, id, "message", msg),
      close = function(...) ws_send(name, id, "close", "")
    )
    app$handler$onWSOpen(ws)
    app$sockets[[as.character(id)]] <- list(message = function(text) on_message(FALSE, text), close = function() if (!is.null(on_close)) on_close())
    arr$shiny_apps[[name]] <- app
    invisible(TRUE)
  }
  arr$shiny_ws_message <- function(name, id, text) {
    deep()
    s <- arr$shiny_apps[[name]]$sockets[[as.character(id)]]
    if (!is.null(s)) s$message(text)
    arr$shiny_tick()
  }
  arr$shiny_ws_close <- function(name, id) {
    app <- arr$shiny_apps[[name]]
    s <- app$sockets[[as.character(id)]]
    if (!is.null(s)) { s$close(); app$sockets[[as.character(id)]] <- NULL; arr$shiny_apps[[name]] <- app }
    invisible()
  }
  # Shiny's housekeeping: timers (invalidateLater), reactive updates, sending outputs.
  arr$shiny_tick <- function() {
    deep()
    if (!length(ls(arr$shiny_apps))) return(invisible())
    tryCatch({
      shiny:::timerCallbacks$executeElapsed()
      shiny:::flushReact()
      shiny:::flushPendingSessions()
      if (requireNamespace("later", quietly = TRUE)) later::run_now(0)
    }, error = function(e) cat("Shiny: ", conditionMessage(e), "\n", sep = "", file = stderr()))
    invisible()
  }

  # In a browser there's no port to listen on: runApp() and printing a shinyApp() open the App tab.
  patch_shiny <- function(...) {
    ns <- asNamespace("shiny")
    run <- function(appDir = getwd(), ...) arr$shiny_open(appDir)
    utils::assignInNamespace("runApp", run, ns = "shiny")
    registerS3method("print", "shiny.appobj", function(x, ...) invisible(arr$shiny_open(x)), envir = ns)
    if ("package:shiny" %in% search()) {
      env <- as.environment("package:shiny")
      unlockBinding("runApp", env)
      assign("runApp", run, envir = env)
      lockBinding("runApp", env)
    }
  }
  setHook(packageEvent("shiny", "onLoad"), patch_shiny)
  setHook(packageEvent("shiny", "attach"), patch_shiny)

  # Only `.arr` itself goes on the search path, so none of these helpers can hide R's own functions.
  holder <- attach(NULL, name = ".arr", warn.conflicts = FALSE)
  assign(".arr", arr, envir = holder)
})
