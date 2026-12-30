---
name: betterui
description: "Load this BEFORE writing the reply in OpenCode Rune when the answer shows several pieces the user will scan or act on: data or metrics, the weather, prices, a comparison or ranking, a change over time, parts of a total, research findings with links, generated files or media (2+ audio, image, video or export outputs with specs and next steps), the progress or status of real work, steps or a plan, or options to choose from. Keep the prose short and add one native card in a hidden <!--betterui ... --> comment: metrics, charts, tables, timelines, steps, progress, sources, choice cards, forms or wizards. Never on the phone app. Skip it for chit-chat, code, explanations, definitions, tutorials, a yes/no, a single number or date, or anything that fits in two sentences. Not for drawings, diagrams or how something works: that is betterui-board, when the board is on in this chat. Not for mockups or sketches of a UI, screen or flow: that is rune-ui."
---

# Generative UI (BetterUI)

A small program in a hidden HTML comment draws as a native card under your reply. `<!--betterui` and `-->` go alone on their lines, at the end of the reply, never in a code fence. One statement per line, `name = expression`, with `root` as the card:

<!--betterui
root = Card("Weekly revenue", "Dec 1 – Dec 7", "chart", [stats, trend, next])
stats = Metrics([Metric("Revenue", money(48210), "+12.4%", [31, 34, 38, 44, 48]), Metric("Refunds", 31, "+5.1%", {good: "down"})])
trend = AreaChart("By day", ["Mon", "Tue", "Wed", "Thu", "Fri"], [Series("This week", [52, 61, 58, 74, 81]), Series("Last week", [48, 53, 56, 61, 72])])
next = Suggestions(["Why did Friday spike?", "Compare with November"])
-->

## When

- **Desktop only.** If the user's latest message carries `[MOBILE_CLIENT_NO_GENUI]`, a card is invisible: put the data itself in short Markdown. Check it again right before the final reply; that is when it gets forgotten.
- **Only with 3 or more facts, numbers, options or steps**, or something to choose or fill in. Anything simpler is prose: a definition, an explanation, a yes/no, one figure.
- A drawing or how something works: `betterui-board`, if the board is on in this chat. A mockup of a screen: `rune-ui`. Never put a program in a ```` ```ui ```` fence.
- Never to ask for payment details, nor with data you have not gathered yet.

## How

1. **One comment per reply, one `Card`, 2–5 blocks, at most 8 rows or points.** For more, aggregate or show the top 5 plus "Other". Never a card inside a card.
2. **Prose is 1–3 sentences:** the takeaway in bold and what it means. Do not repeat what the card shows, and no Markdown table beside it.
3. **Pick the visual from the content**, not the same stack every time:

| The answer is about | Use |
|---|---|
| A verdict | `Notice` + `KeyValue` |
| A few key numbers | `Metrics` |
| Comparing options | `Table` (3–5 rows, the deciding columns) or `BarList` |
| Change over time | `LineChart` / `AreaChart` |
| Parts of a total | `DonutChart` / `StackedBarChart` |
| A ranking | `BarList` |
| A process or a plan | `Steps` / `Timeline` |
| Research with links | `Notice` + `Sources` |
| Generated files | `Metrics` + `List` of `Item`s with `copy(path)` |
| Status of work | `Progress` / `KeyValue` with tones |
| The weather | `Weather` |
| The user must choose | `Choice`, then end the turn |
| Data to collect | `Form`, then end the turn |

4. Tables: at most 4 columns, cells of 25 characters or fewer.
5. Every number comes from a tool, the user or the context, with its unit and period. Write "example" only on numbers you made up.
6. Every visible string is in the user's language; component, helper and tone names stay as they are. Leave `theme` out unless the user asks for a style.
7. With a `Choice` or `Form` the prose is one line of context: do not repeat the options or choose for the user. One way to answer per card.
8. You only receive the text of `reply(...)`, so it must stand alone: `reply("Booking request for Friday: " + $people + " people at " + $time)`, never "Yes". Option titles and button labels are unique and make sense as the user's message.
9. A click does nothing by itself. Confirm or act with tools before saying "done".
10. After an answer, go on with prose or a new, different card: the same code brings back the same locked card.

## Language

- `name = expr`, `$state = expr` (this card's), `@state = expr` (shared by the chat's cards). Names may be used before they are defined; a statement may span lines while a bracket is open.
- Values: `"text"`, `12.5`, `true`, `null`, `[a, b]`, `{label: "x"}`. Operators: `+ - * / %`, comparisons, `&& || !`, `c ? a : b`. `+` joins text.
- Helpers: `money(n, "€")` (always give the currency; comma thousands), `compact(n)`, `pct(n)`, `round(n, d)`, `sum(list)`, `avg(list)`, `len(list)`, `join(list, sep)`, `checked(items, $flags)`.
- Actions, for `Button`, `Submit`, `Option` and `Item`: `reply("text")` sends the user's next message and locks the card, `set($x, v)`, `toggle($x)`, `reset()`, `copy("text")`, `seq(a, b)`. One press sends one message at most.
- A bare `$var` as the whole argument binds an input to it: `Input("Time", $time)`, never `$time + ""`.
- Tones: `success`, `warning`, `danger`, `info`, `accent`, `neutral`. Icons: `chart`, `globe`, `code`, `terminal`, `shield`, `flask`, `cube`, `branch`, `checklist`, `photo`, `audio`, `video`, `file`, `search`, `settings`, `lock`, `refresh`, `brain`, `rocket`, `chat`.

## Components

`?` marks what may be left out.

- `Card(title?, subtitle?, icon?, badge?, [children])`, `Section(title?, [children])`, `Columns([a, b])`, `Tabs(["A", "B"], [a, b])`, `Accordion([Panel("Title", content)])`
- `Text("…", "muted|strong|caption"?)`, `Markdown("…")`, `Code("…", "ts")`, `Notice(title, body?, tone?)`, `Badge("text", tone?)`
- `KeyValue([["Owner", "Ana"], ["Status", "In review", "warning"]])`
- `List("Title"?, [Item(title, subtitle?, trailing?, icon?, action?)])`
- `Timeline([Event(title, time?, detail?, tone?)])`, `Steps(["Plan", "Build", "Ship"], currentIndex)`
- `Sources([["Title", "https://…", "extract?"]])`, `Link("Docs", "https://…")`: pressing copies the address or path
- `Metrics([Metric(label, value, delta?, trend?, {good: "down"}?)])`: a rise is green and a fall red. **For costs, errors, waiting or anything better when it falls, add `{good: "down"}`**; `{good: "none"}` takes no side
- `Progress(label, percent, valueText?, tone?)`
- `LineChart(title?, labels, [Series(name, values)])`, `AreaChart(...)`, `StackedBarChart(...)`; `BarChart(title?, [["Mon", 3], ["Tue", 5]], {highlight: "Tue"}?)`
- `DonutChart(title?, [["New", 512], ["Returning", 772]], centerText?)`, `BarList(title?, pairs)`
- `Table(["Col", "Col"], [[cell, cell]], {highlight: "min|max|rowmin|rowmax", total: true, caption: "…"}?)`
- `Weather(city, temperature, condition, [["Fri", 21]])`
- `Choice(title?, [Option(title, description?, icon?, action?), "plain option"], {multi: true}?)`
- `Suggestions(["follow-up 1", "follow-up 2"])`: 1–3 chips that send their text
- `Form(title?, [inputs…, Actions([Submit(label, reply(…))])])` with `Input(label, $v, placeholder?, {required: true, type: "email"}?)`, `TextArea`, `Select(label, ["a", "b"], $v)`, `Segmented(label, ["a", "b"], $v)`, `Toggle(label, $v)`, `Stepper(label, $v, min, max)`, `Slider(label, $v, min, max, step)`, `Checklist(title?, ["a", "b"], $flags)`
- `Actions([Button(label, action?, "primary|secondary|ghost|danger"?, icon?)])`

Anything else (wizard, multi-select, validation, data table, kanban, funnel, scatter, heatmap, diff, video, gallery, product, ticker, themes, stable card ids, every helper) is in `CATALOG.md`, in this skill's folder: read it only when you need one of those.

## Patterns

Choice:
<!--betterui
root = Card("Pick a deployment strategy", "~2k rps, 3 replicas", [opts])
opts = Choice([Option("Canary", "5% first, watch errors 15 min", "flask"), Option("Blue-green", "Instant rollback, 2× capacity", "refresh"), Option("Rolling", "One pod at a time", "cube")])
-->

Form whose answer comes back as text:
<!--betterui
root = Card("Friday booking", [form])
$people = 4
$time = "20:00"
form = Form([Stepper("People", $people, 1, 12), Segmented("Time", ["19:30", "20:00", "20:30"], $time), Actions([Submit("Request booking", reply("Booking request for Friday: " + $people + " people at " + $time))])])
-->

Research verdict:
<!--betterui
root = Card("MacBook Air M4 vs Pro M4", "For coding + light video", [verdict, facts, src])
verdict = Notice("Pick the Air", "Same chip for your workloads; €700 cheaper", "success")
facts = KeyValue([["Battery", "18 h vs 22 h"], ["Fan", "None vs active"], ["Price difference", "€700", "warning"]])
src = Sources([["Benchmarks", "https://example.com/bench"], ["Battery test", "https://example.com/battery"]])
-->

## Before you send

Close every quote and bracket: a statement that can't be read is left out, and the user sees that a part is missing. Check the end of long lines: `Choice([Option("A", "why", "video", reply("A"))])` closes the option, the list and `Choice`. No `;`, no `//` inside expressions, inner quotes as `\"`, never `-->` inside a text (write `→`). Names are CamelCase exactly as above; an unknown one draws nothing. `root` exactly once.
