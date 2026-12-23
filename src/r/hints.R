# Plain-English explanations for the R errors and warnings beginners meet most often.
# `.arr$hint_for(message, call, env)` returns a short explanation (Markdown) or NULL.

local({
  arr <- get(".arr", envir = as.environment(".arr"))

  closest <- function(word, options) {
    options <- unique(options[nzchar(options)])
    if (!length(options)) return(NULL)
    d <- utils::adist(tolower(word), tolower(options))[1, ]
    best <- which.min(d)
    if (length(best) && d[best] <= max(1, floor(nchar(word) / 3))) options[best] else NULL
  }
  visible_names <- function(env) {
    out <- character()
    e <- env
    while (!identical(e, emptyenv())) { out <- c(out, ls(e)); e <- parent.env(e) }
    unique(c(out, unlist(lapply(search(), function(s) tryCatch(ls(s), error = function(e) character())))))
  }
  # Functions people reach for before loading the package they come from.
  needs <- c(
    `%>%` = "dplyr", mutate = "dplyr", filter = "dplyr", select = "dplyr", summarise = "dplyr", summarize = "dplyr",
    group_by = "dplyr", arrange = "dplyr", left_join = "dplyr", inner_join = "dplyr", count = "dplyr", tibble = "tibble",
    ggplot = "ggplot2", aes = "ggplot2", geom_point = "ggplot2", geom_bar = "ggplot2", geom_histogram = "ggplot2", geom_line = "ggplot2",
    read_csv = "readr", write_csv = "readr", read_excel = "readxl", pivot_longer = "tidyr", pivot_wider = "tidyr", drop_na = "tidyr",
    str_detect = "stringr", str_replace = "stringr", str_to_lower = "stringr", ymd = "lubridate", mdy = "lubridate", dmy = "lubridate",
    map = "purrr", skim = "skimr", clean_names = "janitor", shinyApp = "shiny", fluidPage = "shiny", kable = "knitr",
    tidy = "broom", glimpse = "dplyr", as_tibble = "tibble", fromJSON = "jsonlite", melt = "reshape2"
  )

  arr$hint_for <- function(msg, call = "", env = globalenv()) {
    m <- function(pattern) { r <- regmatches(msg, regexec(pattern, msg, perl = TRUE))[[1]]; if (length(r)) r else NULL }

    if (!is.null(x <- m("object '([^']+)' not found"))) {
      name <- x[2]
      if (name %in% c("TRUE", "FALSE", "true", "false")) return("R writes true and false in capitals: `TRUE` and `FALSE`.")
      if (name %in% c("null", "None", "none")) return("R's word for \"nothing\" is `NULL` (in capitals), and a missing value is `NA`.")
      near <- closest(name, visible_names(env))
      if (!is.null(near)) return(sprintf("There's no variable called `%s`. Did you mean `%s`? R names are case-sensitive.", name, near))
      return(sprintf("There's no variable called `%s` yet. Create it first (for example `%s <- ...`), or check the spelling. If it's a column, refer to it inside the data, like `df$%s`, or inside a dplyr verb.", name, name, name))
    }
    if (!is.null(x <- m("could not find function \"([^\"]+)\""))) {
      name <- x[2]
      pkg <- needs[name]
      if (!is.na(pkg)) return(sprintf("`%s()` comes from the **%s** package. Load it first with `library(%s)` (arr installs it for you the first time).", name, pkg, pkg))
      near <- closest(name, Filter(function(n) exists(n, mode = "function"), visible_names(env)))
      if (!is.null(near)) return(sprintf("There's no function called `%s()`. Did you mean `%s()`?", name, near))
      return(sprintf("R doesn't know a function called `%s()`. Check the spelling, define it with `%s <- function(...) { ... }`, or load the package it comes from with `library()`.", name, name))
    }
    if (!is.null(x <- m("there is no package called [\u2018'`]([^\u2019'`]+)"))) {
      return(sprintf("The **%s** package isn't installed yet. Run `install.packages(\"%s\")` once. If you're offline, connect to the internet first.", x[2], x[2]))
    }
    if (grepl("non-numeric argument to binary operator", msg, fixed = TRUE))
      return("You tried to do arithmetic with something that isn't a number, often text that looks like a number (\"5\"). Check with `class(x)`, and convert with `as.numeric(x)`.")
    if (grepl("non-numeric argument to mathematical function", msg, fixed = TRUE))
      return("A maths function such as `log()` or `sqrt()` was given text instead of numbers. Convert it first with `as.numeric()`.")
    if (grepl("argument is not numeric or logical", msg, fixed = TRUE))
      return("`mean()` (and similar) needs numbers. If this is a data frame column read from a file, it may have been read as text. Check with `str(df)`.")
    if (!is.null(x <- m("unexpected (symbol|numeric constant|string constant|'\\)'|'\\}'|'else'|input|'='|',')"))) {
      what <- x[2]
      if (what == "'else'") return("An `else` must start on the same line as the `}` that closes its `if`: write `} else {`.")
      if (what %in% c("symbol", "numeric constant", "string constant")) return("R found two things side by side with nothing between them. You may be missing a comma, an operator (`+`, `*`, `<-`) or a closing bracket on this line or the one before.")
      if (what == "')'" || what == "'}'") return("There's a closing bracket without a matching opening one. Count your brackets on this line and the lines above.")
      if (what == "input") return("R found a character it doesn't understand. Code copied from a document often has curly quotes (\u201c \u201d) or long dashes: retype them as plain `\"` and `-`.")
      if (what == "','") return("There's a comma where R didn't expect one, perhaps an extra one or one outside brackets.")
      if (what == "'='") return("Use `==` to compare two values, and `<-` (or `=`) only to store a value.")
    }
    if (grepl("unexpected end of input", msg, fixed = TRUE) || grepl("INCOMPLETE_STRING", msg, fixed = TRUE))
      return("The code ends before something is finished: a bracket `(`, `{` or `[`, or a quote, was opened but never closed.")
    if (grepl("subscript out of bounds", msg, fixed = TRUE))
      return("You asked for an element or column that doesn't exist, for example item 5 of a list with 3 items. Check the size with `length()`, `dim()` or `names()`.")
    if (grepl("undefined columns selected", msg, fixed = TRUE))
      return("One of the column names isn't in the data frame. Check the exact spelling with `names(df)`. For rows, put a comma after the condition: `df[df$x > 1, ]`.")
    if (!is.null(x <- m("arguments imply differing number of rows: (.*)")))
      return(sprintf("Every column of a data frame must have the same length, but these have %s values. Check the vectors you're combining.", x[2]))
    if (grepl("replacement has \\d+ rows?, data has \\d+", msg, perl = TRUE))
      return("The new column must have one value per row (or a single value for all rows).")
    if (grepl("the condition has length > 1", msg, fixed = TRUE))
      return("`if` checks one TRUE/FALSE value, but this condition has many. Use `ifelse()` (or `dplyr::if_else()`) to work on a whole vector, or `any()` / `all()` to combine them.")
    if (grepl("missing value where TRUE/FALSE needed", msg, fixed = TRUE))
      return("The condition is `NA`, so R can't decide. A missing value got into the comparison. Check for it with `is.na()`, or use `isTRUE()`.")
    if (grepl("argument of length 0", msg, fixed = TRUE))
      return("The condition is empty (length 0), often because a column or list item doesn't exist and gave `NULL`. Check the name.")
    if (grepl("cannot open the connection", msg, fixed = TRUE) || grepl("cannot open file", msg, fixed = TRUE) || grepl("does not exist in current working directory", msg, fixed = TRUE)) {
      return(sprintf("R can't find that file. You're in `%s`. Check the name and folder in the Explorer, or upload the file first.", getwd()))
    }
    if (grepl("could not find function \"%>%\"", msg, fixed = TRUE) || grepl("could not find function \"|>\"", msg, fixed = TRUE))
      return("The pipe `%>%` comes from dplyr (or magrittr): run `library(dplyr)` first. R's built-in pipe `|>` works without any package.")
    if (grepl("unused argument", msg, fixed = TRUE))
      return("The function doesn't have an argument with that name. Check its arguments with `args(function_name)` or its help page with `?function_name`.")
    if (!is.null(x <- m("argument \"([^\"]+)\" is missing, with no default")))
      return(sprintf("The function needs a value for `%s`, and you didn't give one.", x[2]))
    if (grepl("NAs introduced by coercion", msg, fixed = TRUE))
      return("Some values couldn't be turned into numbers, so they became `NA`. Look for text such as \"n/a\", commas or currency signs in the data.")
    if (grepl("longer object length is not a multiple of shorter object length", msg, fixed = TRUE))
      return("Two vectors of different lengths were combined, so R reused the shorter one. That's usually a mistake: check their lengths.")
    if (grepl("Removed \\d+ rows? containing (missing|non-finite)", msg, perl = TRUE))
      return("ggplot2 left out rows with missing values. Remove or fill them first if you want them shown.")
    if (grepl("aesthetics must be either length 1 or the same as the data", msg, fixed = TRUE))
      return("Inside `aes()`, use column names of the data you gave `ggplot()`, not separate vectors.")
    if (grepl("must be a vector, not a function", msg, fixed = TRUE) || grepl("object of type 'closure' is not subsettable", msg, fixed = TRUE))
      return("That name is a function, not your data. For example, `df` and `data` are built-in functions in R. Check that you created the variable first.")
    if (grepl("cannot allocate vector", msg, fixed = TRUE))
      return("That needs more memory than the browser allows. Work with a smaller sample of the data.")
    if (grepl("is not a graphics device|figure margins too large", msg))
      return("The plot doesn't fit. Make the plot smaller, or reduce the margins with `par(mar = c(4, 4, 1, 1))`.")
    if (grepl("Can't subset columns that don't exist", msg, fixed = TRUE) || grepl("Column `.*` doesn't exist", msg))
      return("That column isn't in the data. Check the exact names with `names(df)`; they are case-sensitive.")
    if (grepl("Can't combine", msg, fixed = TRUE))
      return("You're combining values of different types (for example numbers and text) in one column. Convert them to one type first.")
    NULL
  }
})
