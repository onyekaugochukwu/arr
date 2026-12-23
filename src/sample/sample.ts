// The starter workspace students see the first time they open arr: a welcome script,
// a base-R notebook, a tidyverse notebook, a Shiny app and the Naija Mart data
// (the same made-up online store as in dbify and pycode, arr's Python and SQL siblings) as CSV files.
import store from './naija-mart.json';

function csv(columns: string[], rows: unknown[][]): string {
  const cell = (v: unknown) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return [columns.join(','), ...rows.map((r) => r.map(cell).join(','))].join('\n') + '\n';
}

type SampleCell = { type: 'code' | 'markdown'; source: string; check?: string; hint?: string };

function notebook(cells: SampleCell[]): string {
  return JSON.stringify(
    {
      cells: cells.map((c, i) => ({
        cell_type: c.type,
        id: `cell${i + 1}`,
        metadata: c.check ? { arr: { exercise: { check: c.check, ...(c.hint ? { hint: c.hint } : {}) } } } : {},
        source: c.source.split(/(?<=\n)/),
        ...(c.type === 'code' ? { execution_count: null, outputs: [] } : {}),
      })),
      metadata: {
        kernelspec: { name: 'ir', display_name: 'R (arr)', language: 'R' },
        language_info: { name: 'R', file_extension: '.r', mimetype: 'text/x-r-source' },
      },
      nbformat: 4,
      nbformat_minor: 5,
    },
    null,
    1,
  );
}

export function sampleFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const t of (store as { tables: { name: string; columns: { name: string }[]; rows: unknown[][] }[] }).tables) {
    files[`data/${t.name}.csv`] = csv(t.columns.map((c) => c.name), t.rows);
  }

  files['welcome.R'] = `# Welcome to arr!
#
# Press the Run button (or F5) to run this file. Its output appears in the
# console below. Put the cursor on a line and press Ctrl+Enter to run just that line.

name <- readline("What is your name? ")
cat("Hello, ", name, "! Let's count to five:\\n", sep = "")

for (number in 1:5) {
  cat(number, "squared is", number^2, "\\n")
}

# A quick chart of the squares
barplot((1:5)^2, names.arg = 1:5, col = "steelblue", main = "Squares")
`;

  files['notebooks/01_r_basics.ipynb'] = notebook([
    {
      type: 'markdown',
      source: `# R basics with Naija Mart

Naija Mart is a made-up online store. Its data is in the \`data\` folder as CSV files.

Run a cell with **Shift+Enter**. Run them in order from the top. Hover over any function name to see its help.`,
    },
    { type: 'code', source: `customers <- read.csv("../data/customers.csv")\nhead(customers)` },
    { type: 'markdown', source: `How many customers live in each state? \`table()\` counts, and \`sort()\` puts the biggest first.` },
    { type: 'code', source: `head(sort(table(customers$state), decreasing = TRUE), 10)` },
    { type: 'markdown', source: `Join order lines to products with \`merge()\`, then total the revenue per category with \`aggregate()\`.` },
    {
      type: 'code',
      source: `products <- read.csv("../data/products.csv")
items <- read.csv("../data/order_items.csv")

lines <- merge(items, products[, c("product_id", "category")], by = "product_id")
lines$revenue <- lines$quantity * lines$unit_price
revenue <- aggregate(revenue ~ category, data = lines, FUN = sum)
revenue <- revenue[order(revenue$revenue), ]
revenue`,
    },
    {
      type: 'code',
      source: `par(mar = c(4, 9, 2, 1))
barplot(revenue$revenue, names.arg = revenue$category, horiz = TRUE, las = 1,
        col = "#4f9cf7", main = "Revenue by category (naira)")`,
    },
    {
      type: 'markdown',
      source: `## Try it yourself

Each exercise has a **Check** button: write your answer in the cell, then press Check.

**Exercise 1.** Which payment method is used most? Store its name in a variable called \`top_method\`. (The data is in \`../data/payments.csv\`.)`,
    },
    {
      type: 'code',
      source: `payments <- read.csv("../data/payments.csv")\n\ntop_method <- NA\ntop_method`,
      hint: 'Use `table()` on the `method` column, then `names(which.max(...))` to get the most common one.',
      check: `expected <- names(which.max(table(read.csv("../data/payments.csv")$method)))
if (identical(top_method, NA)) stop("Replace the NA with your answer.")
if (!is.character(top_method)) stop("top_method should be the method's name (text), but it is ", class(top_method)[1], ".")
if (!identical(top_method, expected)) stop("\`", top_method, "\` isn't the most used payment method. Count how often each method appears.")
`,
    },
    {
      type: 'markdown',
      source: `**Exercise 2.** What is the average delivery fee in each state? Orders are in \`orders.csv\`; each customer's state is in \`customers.csv\`. Store the result in \`fee_by_state\`: a data frame with columns \`state\` and \`delivery_fee\`.`,
    },
    {
      type: 'code',
      source: `orders <- read.csv("../data/orders.csv")\n\nfee_by_state <- NA\nfee_by_state`,
      hint: 'Merge `orders` with `customers[, c("customer_id", "state")]` by `customer_id`, then `aggregate(delivery_fee ~ state, data = ..., FUN = mean)`.',
      check: `o <- merge(read.csv("../data/orders.csv"), read.csv("../data/customers.csv")[, c("customer_id", "state")], by = "customer_id")
expected <- aggregate(delivery_fee ~ state, data = o, FUN = mean)
if (!is.data.frame(fee_by_state)) stop("fee_by_state should be a data frame with one row per state.")
if (!all(c("state", "delivery_fee") %in% names(fee_by_state))) stop("fee_by_state needs the columns state and delivery_fee.")
if (!setequal(fee_by_state$state, expected$state)) stop("fee_by_state should have one row for each of the ", nrow(expected), " states.")
got <- fee_by_state[match(expected$state, fee_by_state$state), "delivery_fee"]
if (any(abs(got - expected$delivery_fee) > 0.01)) stop("The averages don't match yet. Did you use mean on delivery_fee?")
`,
    },
  ]);

  files['notebooks/02_tidyverse.ipynb'] = notebook([
    {
      type: 'markdown',
      source: `# The tidyverse with Naija Mart

The same questions, answered with **dplyr** and **ggplot2**. The first \`library()\` installs the packages (once), so it takes a moment.`,
    },
    { type: 'code', source: `library(dplyr)\nlibrary(ggplot2)\n\ncustomers <- read.csv("../data/customers.csv")\nglimpse(customers)` },
    { type: 'code', source: `customers |>\n  count(state, sort = TRUE) |>\n  head(10)` },
    {
      type: 'code',
      source: `products <- read.csv("../data/products.csv")
items <- read.csv("../data/order_items.csv")

revenue <- items |>
  inner_join(products |> select(product_id, category), by = "product_id") |>
  mutate(revenue = quantity * unit_price) |>
  group_by(category) |>
  summarise(revenue = sum(revenue)) |>
  arrange(revenue)
revenue`,
    },
    {
      type: 'code',
      source: `ggplot(revenue, aes(x = revenue, y = reorder(category, revenue))) +
  geom_col(fill = "#4f9cf7") +
  labs(x = "Revenue (naira)", y = NULL, title = "Revenue by category") +
  theme_minimal()`,
    },
  ]);

  files['apps/sales/app.R'] = `# A small Shiny app. Press Run (F5): it opens in an App tab.
library(shiny)

orders <- read.csv("../../data/orders.csv")

ui <- fluidPage(
  titlePanel("Naija Mart orders"),
  sidebarLayout(
    sidebarPanel(
      selectInput("status", "Order status", choices = sort(unique(orders$status))),
      sliderInput("bins", "Bars", min = 5, max = 40, value = 15)
    ),
    mainPanel(
      plotOutput("fees"),
      textOutput("summary")
    )
  )
)

server <- function(input, output) {
  chosen <- reactive(orders[orders$status == input$status, ])
  output$fees <- renderPlot({
    hist(chosen()$delivery_fee, breaks = input$bins, col = "#4f9cf7", border = "white",
         main = paste("Delivery fees:", input$status, "orders"), xlab = "Delivery fee (naira)")
  })
  output$summary <- renderText({
    sprintf("%d orders, average fee %.0f naira", nrow(chosen()), mean(chosen()$delivery_fee))
  })
}

shinyApp(ui, server)
`;

  return files;
}
