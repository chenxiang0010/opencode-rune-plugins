# BetterUI: the whole catalog

For what `SKILL.md` leaves out. Its rules stand: one card, 2–5 blocks, short prose.

## Language

- Statements: `name = expr`, `$state = expr` (local to the card, starts at that value) or `@state = expr` (shared by every card in the chat, persisted per session). Names can be used before they are defined. A statement may span lines while a bracket is open.
- Values: `"text"`, numbers, `true/false/null`, lists `[a, b]`, maps `{label: "x", value: 3}`, `a.b`, `a[0]`.
- Operators: `+ - * / %`, `== != < > <= >=`, `&& || !`, `cond ? a : b`. `+` joins text.
- Helpers: `money(n, "€")`, `compact(n)` (12.4K), `pct(n)`, `round(n, d)`, `fixed(n, d)`, `floor`, `ceil`, `abs`, `sum(list)`, `avg(list)`, `min`, `max`, `len`, `count(list)` (true items), `join(list, sep)`, `upper`, `lower`, `contains(text, part)`, `str(v)`, `plural(n, "item")`, `pick(map, key)`, `keys(map)`, `filter(list)`, `range(n)`, `checked(items, $flags)`, `num(text)`. `num()` reads local formats: `num("1.240,50")` → 1240.5, `num("12,5")` → 12.5, `num("1,240.50")` → 1240.5, `num("1,240")` → 1240. With both separators the last one is the decimal; with only a comma it is decimal unless it is a thousands separator (exactly 3 digits after it in a grouped integer).
- Actions (only as the action of `Button`, `Option`, `Item`, `Submit` or `ProductCard`, or as `Wizard`'s `finalAction`): `reply("text")` sends the user's next message, `set($x, expr)`, `toggle($x)`, `push($list, expr)`, `toggleIn($list, value)` (adds the value if absent, removes it if present), `remove($list, value)`, `reset()`, `open("https://…")`, `copy("text")`, `seq(a, b)`. `reply("text", "multi")` allows several replies and does not lock the card; plain `reply("text")` replies once (mode `"once"`), then locks the card and shows its Change button, which unlocks it. `reset()` with no arguments also unlocks the card. Everything stays inline: `open(url)` and `Link` copy the URL, nothing opens a browser or side panel.
- `@state` reads like `$state`: `set`, `toggle`, `push`, `reset` and bound fields (`Input("x", @nombre)`) work on it the same way, shared across the chat's cards.
- A `$var`/`@var` passed to an input binds it: the input reads and writes that state.
- `Card(..., {id: "viaje"})` gives the card a stable id: a later program with the same id in the same chat is the same card and continues its state, instead of starting over by code hash.
- No loops, functions or HTML. For color use tone names (`success`, `info`…), not hex. Unknown parts are left out; a statement that can't be read is left out with a notice under the card. One press sends one message at most.

## Catalog

Layout
- `Card(title?, subtitle?, icon?, badge?, [children], {id: "viaje", theme: "neon-eva"}?)` — the root, always flat in the chat. `Surface([...])` is the same. The user picks the style in BetterUI's settings, so leave `theme` out; set it only when the user asks for a style in the chat (dark: `neon-eva`, `crystal-fantasy`, `cyberpunk`, `terminal-retro`, `nordic-frost`, `mono-ink`, `ocean-deep`, `high-contrast`; light: `anime-pastel`, `ghibli-sage`, `paper-sepia`, `bauhaus`, `rose-quartz`, `desert-sand`, `mono-ink-light`). A style of the other mode falls back to the current mode's.
- `Section(title?, [children])`, `Columns([a, b, c])`, `Grid([items], cols)`, `Row([...])`, `Group([...])`, `Header(title, subtitle?, icon?)`, `Divider()`, `Spacer()`
- `Tabs(["A", "B"], [contentA, contentB], $tab?)`
- `Accordion([Panel("Title", content, "subtitle?")])`, `Disclosure("Title", content)`
- `Kanban([["To do", ["a", "b"]], ["Done", ["c"]]], $board)` — columns whose cards move by drag/drop; the board lives in `$board`.

Content
- `Text("…", "title|heading|muted|caption|strong|mono"?)` (also `Title("…")`, `Heading("…")`, `Caption("…")`), `Markdown("…")`, `Code("…", "ts")` (discreet copy icon copies the exact code), `Quote("…", "who")`
- `Notice(title, body?, tone?)` — tinted callout
- `Badge("text", tone?)`, `Status("Deploying", tone?)` (the dot blinks when the text or tone says working, running, building, deploying, loading, syncing or in progress), `Tags(["a", "b"], tone?)`
- `KeyValue([["Owner", "Ana"], ["Status", "In review", "warning"]])`
- `List("Title"?, [Item(title, subtitle?, trailing?, icon|name|imageUrl?, action?)])`
- `Timeline([Event(title, time?, detail?, tone?)])`, `Steps(["Plan", "Build", "Ship"], currentIndex)`
- `Avatar("Ana Ruiz", "Design")`, `Image("https://…", "caption"?)`, `Gallery([urls], cols?)`
- `Link("Docs", "https://…")` — an inline chip that copies the address or path
- `Sources([["Title", "https://…", "extract?"]])` — source list with domain; tapping copies the address or path
- `Rich([["plain"], ["bold", "strong"], ["link", "https://…"]])` — enriched text
- `DiffCard("file.js", before, after)` — before/after diff (two `Code` blocks); its header copy icon copies a plain unified diff (`--- a/file`, `+++ b/file`, ` `/`-`/`+` lines), and each `Code` block copies only its side
- `Video("https://….mp4", "title?", {poster, muted, playing, loop, volume, fit}?)`, `Carousel(["url", …], "title?")` — video (`http(s)` URL or local file inside the plugin/workspace; never `/api/...` or another scheme; poster: URL, `data:image` or plugin file); one image at a time with previous/next and dots

Data
- `Metrics([Metric(label, value, delta?, trend?, {good: "up"|"down"|"none"}?)])` — delta like `"+12%"`/`"-3%"`, trend a number list. `good` says which way is good news; without it a rise is green, except for labels such as cost, errors or latency, which stay neutral
- `Progress(label, percent, valueText?, tone?)`, `Ring(label, percent)`, `Gauge(label, percent)`
- `LineChart(title?, labels, [Series(name, values)])` or `LineChart([["Mon", 3], ["Tue", 5]])`
- `AreaChart(...)` same shapes, filled. `BarChart(title?, data, {highlight: "label"}?)` — respects each series' colour like `LineChart` (`Series(name, values, color)`)
- `DonutChart(title?, [["New", 512], ["Returning", 772]], centerText?)`
- `BarList(title?, pairs)` ranked bars, `ShareBar(pairs)` one stacked bar, `Sparkline(values)`
- `StackedBarChart(title?, labels, [Series(name, values)])`, `FunnelChart(title?, [["Visits", 1000], ["Signups", 300]])`, `ScatterChart(title?, [Series("A", [[x, y], …])])`, `Heatmap(title?, rows, columns, [[values]])` — labels and legends are native text, not SVG text
- `Table(["Col", "Col"], [[cell, cell], …], {striped, compact, total, highlight, caption}?)` — options: `striped` zebra rows, `compact` tighter rows, `total` styles the last row as a total, `highlight: "min"|"max"` marks the best value per column and `"rowmin"|"rowmax"` the best per row (e.g. the cheapest provider), `caption` adds a source/note line under the table. Fills the card width; at most 4 columns, cells ≤ 25 characters (otherwise fewer columns, or `KeyValue`); numbers right-align; cells may be `Badge(...)`
- `DataTable(columns, rows, {search: true, sort: true, pageSize: 10})` — same look as `Table` (its only options are `search`, `sort` and `pageSize`), plus a search field, sorting by tapping a header, pagination and a discreet **Copy CSV** button in the footer, all in local state. Copy CSV copies the header and every filtered/sorted row (all pages, not just the current one) as CRLF CSV with standard quoting
- `ProductCard(name, image, price, rating?, action?)`, `Ticker(symbol, price, change, [trend], {good: "none"}?)`, `Weather(city, temperature, condition, [["Fri", 21], …])`

Actions and input
- `Choice(title?, [Option(title, description?, icon?, action?), "plain option"], {multi: true}?)` — pick-one cards; sends the title unless an action is given. With `{multi: true}` several options can be marked and its Send button sends the chosen titles joined by `", "` (option actions are ignored in that mode)
- `Suggestions(["follow-up 1", "follow-up 2"])` — chips that send their text
- `Actions([Button(label, action?, "primary|secondary|ghost|danger"?, icon?)])`, `Submit(label, action)`
- `Form(title?, [inputs…, Actions([Submit(...)])])`
- `Wizard(title, [Step("Step", [children]), …], $step, finalAction)` — Steps header, only the current step is shown, Previous/Next buttons; it validates the current step's fields before advancing and the final button on the last step runs `finalAction`. `Step(...)` without children stays as today (a single visual step).
- `Input(label, $var, placeholder?)`, `TextArea(label, $var, placeholder?)`
- `Select(label, ["a", "b"], $var)`, `Segmented(label?, ["Week", "Month"], $var)`, `Radio(label, options, $var)`
- `Toggle(label, $var, description?)`, `Checkbox(label, $var, description?)`, `Stepper(label, $var, min, max, step?)`
- `Slider(label, $var, min?, max?, step?, {showValue: true, size: "small"|"normal"|"large"}?)` — bound slider (defaults 0–100, step 1); moving it updates the view live, while `$var`/`@var` is written only when the drag or key step commits (on release). Use it for amounts, percentages and ranges instead of a list of buttons. Example: `Slider("Savings", $percent, 0, 100, 5)`
- `Checklist(title?, ["a", "b"], $flags?)`
- `MultiSelect(label, ["a", "b", "c"], $list, {min: 1, max: 2})` — checkboxes that store the chosen values in `$list`, with a summary in chips
- Validation: a final map on `Input`/`TextArea`/`Select`/`Stepper`: `{required: true, type: "email"|"url"|"number"|"password"|"search"|"hhmm", min, max, minLen, maxLen}`, e.g. `Input("Email", $email, "name@example.com", {required: true, type: "email"})`, `Select("Plan", ["Free", "Pro"], $plan, {required: true})`, `Stepper("People", $n, 1, 12, {required: true})`. An invalid `Input`/`TextArea` is marked invalid, and every invalid field shows a danger caption below it, shown only after the field is touched or Submit is pressed. Inside a `Form`, `Submit` stays disabled while required fields are empty or invalid; pressing it with errors marks every field and sends nothing.
- `type: "password"` masks the entry (`secure`) and that state is not saved; `type: "search"` adds a magnifier icon and clear; `type: "number"` requires a number.
- Once the card is locked (answered in `once` mode), every control — `Toggle`, `Checkbox`, `Radio`, `Stepper`, `Slider`, `Checklist`, `Input`, `Kanban`, `ProductCard` and the rest — is disabled. `Tabs` stay switchable, to read the card.
- Aliases: `Callout`/`Alert` = `Notice`, `Chips` = `Tags`, `Facts` = `KeyValue`, `Stat`/`Stats` = `Metric`/`Metrics`, `Meter` = `Progress`, `Donut`/`PieChart` = `DonutChart`, `ColumnChart` = `BarChart`, `Options`/`OptionList` = `Choice`, `FollowUps` = `Suggestions`, `TextField` = `Input`, `Switch` = `Toggle`, `RadioGroup` = `Radio`, `Board` = `Kanban`, `Stack` = `Group`, `Comparison(pairs)` = `KeyValue` of label/value pairs.

Tones: `success`, `warning`, `danger`, `info`, `accent`, `neutral` (also `done`, `pending`, `error`, `risk`…).
Icons (optional): `chart`, `globe`, `code`, `terminal`, `shield`, `flask`, `cube`, `branch`, `checklist`, `photo`, `audio`, `video`, `file`, `search`, `settings`, `lock`, `refresh`, `brain`, `rocket`, `chat`.

## Easy mistakes

- A duplicated plain name keeps its last value; a duplicated `$state` the first complete one.
- Division by zero gives `0`.
- An unbound `Input`, `TextArea`, `Select` or `Segmented` sends its value at once instead of filling a field. A loose `Checklist`, `Toggle` or `Radio` sends nothing.
- `Card(..., {id: "…"})` keeps its answer too: for a new question use a new id.
