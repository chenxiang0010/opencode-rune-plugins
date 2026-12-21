// The usage report, as a Settings page: totals and a per-provider chart over 24 hours to 90 days, tokens by type, a
// model or day breakdown with list-price value, tool reliability, the Go limits with their pace, the Console export
// and the display options. Ported from opencode-go-usage/src/report.tsx (and panel.tsx's window rows).
//
// Port note: report arrays (`perDay`, `starts`, series `values`) are 0-based; a bucket `index` (1..count, as in the
// Luau and as the hover state holds it) lives at `index - 1`.

const ui = require("@opencode/ui");
const model = require("./model");
const rm = require("./reportmodel");
const chart = require("./chart");
const consoleLib = require("./console");
const Limits = require("./limits");

const DAY = 86_400_000;
const SETTLED = 10 * 60_000;

const H2 = Object.freeze({ size: 13, weight: "semibold", color: "text-strong" });
const BODY = Object.freeze({ size: 13, color: "text-base" });
const WEAK = Object.freeze({ size: 12, color: "text-weak" });
const WEAKER = Object.freeze({ size: 11, color: "text-weaker" });
const NUM = Object.freeze({ size: 12, color: "text-base", tabular: true, textAlign: "end" });
const NUM_DIM = Object.freeze({ size: 12, color: "text-weak", tabular: true, textAlign: "end" });
const CARD = Object.freeze({ pad: 14, gap: 10, radius: 10, fill: "surface-1", border: "border-weak" });
// Desktop's report sections are flat on the page: no card frames (report.tsx .gr-block has no fill
// or border), only the callouts keep one.
const BLOCK = Object.freeze({ gap: 10 });

// Desktop's first series is its chart blue; `status-info` is the palette's bright blue (the
// avatar blue resolves darker, and the theme's accent foreground isn't in Theme.Resolve at all).
const SERIES = ["status-info", "avatar-orange", "avatar-green"];
// report.tsx's TypeBar: input, cache and write are the text colour at 78, 34 and 20 percent; output
// is the series blue and reasoning the same blue at 55 percent.
const TYPE_COLORS = {
  input: ["text-strong", 0.78],
  cache: ["text-strong", 0.34],
  write: ["text-strong", 0.2],
  output: ["status-info", 1.0],
  reasoning: ["status-info", 0.55],
};
// Returns [fill, alpha].
function typeFill(key) {
  const entry = TYPE_COLORS[key] ?? ["text-strong", 1.0];
  return [entry[0], entry[1]];
}

function isTable(value) {
  return typeof value === "object" && value !== null;
}

function vals(t) {
  if (Array.isArray(t)) {
    return t;
  }
  return isTable(t) ? Object.values(t) : [];
}

function clear(map) {
  for (const k of Object.keys(map)) {
    delete map[k];
  }
}

function clamp(x, lo, hi) {
  return Math.min(Math.max(x, lo), hi);
}

// Luau's string.upper: ASCII letters only.
function asciiUpper(text) {
  return String(text).replace(/[a-z]/g, (c) => c.toUpperCase());
}

// Luau's tostring for a value that may be missing.
function tostring(value) {
  return value === undefined || value === null ? "nil" : String(value);
}

const M = {};

M.new = function create(ctx, deps) {
  const f = deps.fmt;
  const limits = deps.limits;
  const display = deps.display;
  const bottomPrefs = deps.bottom;
  const server = ctx.GetService("Server");
  const sessions = ctx.GetService("Sessions");
  const system = ctx.GetService("System");
  const app = ctx.GetService("App");
  // Day buckets start at local midnight; Psychoscript's Date only knows UTC.
  if (typeof system.UtcOffset === "function") {
    rm.setUtcOffset((ms) => system.UtcOffset(ms));
  }
  const images = ctx.GetService("Images");
  const theme = ctx.GetService("Theme");
  // A fresh id per plugin instance: a hot reload restarts the half while the view's memo cache keeps
  // entries whose image handles the old half released, and an unchanged version would show a blank chart.
  const instance = system.RandomId();
  const commands = ctx.GetService("Commands");
  const con = consoleLib.new(ctx);
  const changed = ctx.CreateSignal();
  const keyEditor = ctx.CreateEditor("");
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  const state = {
    range: "month",
    source: undefined, // undefined: Console when connected, else this computer
    view: "tokens", // tokens | cost | limits
    breakdown: "model",
    // This computer's report.
    localReport: undefined,
    localKey: "",
    localLoading: false,
    localFailed: false,
    localGen: 0,
    // The Console export, per range.
    consoleReports: {},
    consoleLoading: false,
    consoleError: undefined,
    consoleKey: "",
    connecting: false,
    // The drawn chart, and the bucket the pointer is over (Desktop's crosshair).
    chartImage: undefined,
    chartTicks: [],
    chartTop: 1,
    hover: undefined,
  };
  const bucketCache = {};
  // The Luau keyed the chart memo by the report table's address; JS objects get a counter instead.
  let reportIds = 0;
  function reportIdentity(report) {
    if (report.__guIdentity === undefined) {
      reportIds += 1;
      report.__guIdentity = "report:" + reportIds;
    }
    return report.__guIdentity;
  }
  // Colour follows the provider, never its rank: each keeps the slot it first got for the window's life.
  const slots = {};
  let slotCount = 0;
  function colorFor(key) {
    if (key === "other") {
      return "text-weaker";
    }
    if (slots[key] === undefined) {
      slots[key] = slotCount % SERIES.length;
      slotCount += 1;
    }
    return SERIES[slots[key]];
  }

  function source() {
    return state.source ?? (con.connected() ? "console" : "local");
  }

  function directory() {
    const routed = sessions.Routed();
    return routed ? routed.directory ?? undefined : undefined;
  }

  function exportRange() {
    if (source() !== "console") {
      return undefined;
    }
    return state.range === "week" ? "7d" : state.range === "month" ? "30d" : state.range === "quarter" ? "90d" : undefined;
  }

  function currentReport() {
    if (source() === "console") {
      return con.connected() ? state.consoleReports[exportRange() ?? ""] : undefined;
    }
    return state.localReport;
  }

  async function stats(from, to, tools) {
    const path = `/api/experimental/session/stats?from=${Math.floor(from)}&to=${Math.floor(to)}&tools=${tools}`;
    const res = await server.RequestAsync("GET", path);
    if (res.ok && isTable(res.json) && isTable(res.json.data)) {
      return res.json.data;
    }
    return undefined;
  }

  // Reads this computer's report: the whole range once and each bucket, six at a time. Async.
  async function loadLocal(range, key) {
    state.localLoading = true;
    state.localFailed = false;
    state.localGen += 1;
    const gen = state.localGen;
    changed.Fire();
    const now = system.Now();
    const list = rm.buckets(range, now);
    const perDay = [];
    let whole = undefined;
    let pending = 1;
    const workers = Math.min(6, list.length);
    let nextIndex = 0;
    task.spawn(async () => {
      whole = await stats(list[0].from, now, "detail");
      pending -= 1;
    });
    pending += workers;
    for (let w = 1; w <= workers; w++) {
      task.spawn(async () => {
        while (!disposed && gen === state.localGen) {
          nextIndex += 1;
          const index = nextIndex;
          if (index > list.length) {
            break;
          }
          const bucket = list[index - 1];
          const cacheKey = `${bucket.from}:${bucket.to}`;
          let value = bucketCache[cacheKey];
          if (!value) {
            value = await stats(bucket.from, bucket.to, "none");
            if (value && bucket.to < now - SETTLED) {
              bucketCache[cacheKey] = value;
            }
          }
          perDay[index - 1] = value || false;
        }
        pending -= 1;
      });
    }
    // The workers share no signal with the page, so poll their count on the frame clock.
    while (pending > 0 && !disposed) {
      await task.wait(0.1);
    }
    if (disposed || gen !== state.localGen) {
      return;
    }
    state.localLoading = false;
    if (!whole) {
      state.localFailed = true;
    } else {
      const starts = list.map((b) => b.from);
      state.localReport = { whole: whole, perDay: perDay, starts: starts, range: range, count: list.length };
    }
    state.localKey = key;
    changed.Fire();
  }

  // Reads the Console export for a range. Async.
  async function loadConsole(range, refresh) {
    state.consoleLoading = true;
    state.consoleError = undefined;
    changed.Fire();
    const result = await con.export(range, refresh);
    state.consoleLoading = false;
    if (disposed) {
      return;
    }
    if (!result.ok || typeof result.csv !== "string") {
      state.consoleError = result.error ?? "server";
      if (result.error === "disconnected" || result.error === "unauthorized" || result.error === "forbidden") {
        clear(state.consoleReports);
      }
    } else {
      const count = range === "7d" ? 7 : range === "30d" ? 30 : 90;
      const report = consoleLib.toStats(consoleLib.parse(result.csv), count, result.updatedAt ?? system.Now());
      report.count = count;
      report.range = range;
      state.consoleReports[range] = report;
    }
    changed.Fire();
  }

  function refresh() {
    const dir = directory();
    task.spawn(async () => {
      await limits.refresh(dir ?? "");
    });
    if (source() === "console") {
      const range = exportRange();
      if (range && con.connected()) {
        task.spawn(async () => {
          await loadConsole(range, true);
        });
      }
      return;
    }
    clear(bucketCache);
    state.localKey = "";
    changed.Fire();
  }

  // Called from a render: schedules what the current choices need, never awaits.
  function ensure() {
    if (source() === "local") {
      const list = rm.buckets(state.range, system.Now());
      const key = state.range + ":" + String(list[0].from);
      if (key !== state.localKey && !state.localLoading) {
        state.localLoading = true;
        task.defer(async () => {
          state.localLoading = false;
          await loadLocal(state.range, key);
        });
      }
    } else {
      const range = exportRange();
      const key = (range ?? "") + ":" + String(con.version());
      if (range && con.connected() && key !== state.consoleKey && !state.consoleLoading) {
        state.consoleKey = key;
        state.consoleLoading = true;
        task.defer(async () => {
          state.consoleLoading = false;
          await loadConsole(range, false);
        });
      }
    }
  }

  // Names and list prices, from the server's model and provider lists (cached reads, safe in a render).
  // Returns [models, providers].
  function catalog() {
    const dir = directory();
    const q = dir ? "?location%5Bdirectory%5D=" + server.EncodeUri(dir) : "";
    const models = server.Resource("/api/model" + q, 1);
    const providers = server.Resource("/api/provider" + q, 1);
    const m = models.json && isTable(models.json.data) ? vals(models.json.data) : [];
    const p = providers.json && isTable(providers.json.data) ? vals(providers.json.data) : [];
    return [m, p];
  }

  // 1.22 的胶囊标签栏，替代原来用按钮手搓的切换条。
  function segmented(view, key, current, options, pick) {
    const items = [];
    for (const o of options) {
      items.push({ id: o.value, label: o.label });
    }
    return ui.tabs({
      key: key,
      items: items,
      value: current,
      variant: "pill",
      size: "small",
      onChange: (event) => {
        if (event.value !== undefined && event.value !== current) {
          pick(event.value);
          changed.Fire();
        }
      },
    });
  }

  // 把主题色映射到 ui.progressBar 支持的 tone。
  function barTone(color) {
    if (color === "status-danger") {
      return "danger";
    }
    if (color === "status-warning") {
      return "warning";
    }
    return "accent";
  }

  function bar(percent, tone, marker) {
    const p = clamp(percent, 0, 100);
    const children = [ui.progressBar({ w: "full", value: p, max: 100, tone: tone, height: 6 })];
    if (marker !== undefined && marker !== null && marker > 0 && marker < 100) {
      children.push(
        ui.row({ pin: { left: 0, right: 0, top: 0 }, w: "full", h: 6 }, [
          ui.box({ h: 6, grow: marker }),
          ui.box({ w: 2, h: 6, fill: "text-strong", help: f.t("pace.marker", { percent: Math.floor(marker + 0.5) }) }),
          ui.box({ h: 6, grow: 100 - marker }),
        ]),
      );
    }
    return ui.box({ w: "full", h: 6 }, children);
  }

  function windowRow(w, now) {
    const left = w.resetsAt - now;
    const resets = left < 60_000 ? f.t("resets.soon") : f.t("resets.in", { duration: model.duration(left) });
    const rows = [
      ui.row({ justify: "between" }, [
        ui.text(f.t("window." + w.key), BODY, { weight: "medium" }),
        ui.text(w.limited ? f.t("pace.limited") : f.t("left", { percent: Math.floor(w.left + 0.5) }), NUM),
      ]),
      bar(w.used, model.levelTone(w.level), w.limited ? undefined : w.elapsed),
      ui.row({ justify: "between" }, [
        ui.text(f.t("pace." + w.pace), WEAK, { help: f.t("pace." + w.pace + ".hint") }),
        ui.text(resets, WEAK, { help: f.t("resets.at", { date: ctx.GetService("I18n").Date(w.resetsAt, "monthDayTime") }) }),
      ]),
    ];
    if (w.runsOutAt !== undefined) {
      rows.push(ui.text(f.t("runs.out", { duration: model.duration(w.runsOutAt - now) }), WEAK, { color: "status-warning" }));
    }
    return ui.col({ key: w.key, gap: 6 }, rows);
  }

  function bannerView(windows, now) {
    // Desktop's banner: the tightest window, when it is limited or close (`panel.tsx` banner).
    const top = model.tightest(windows);
    if (!top || (!top.limited && top.level < 1)) {
      return undefined;
    }
    const danger = top.limited;
    const body = danger
      ? f.t("banner.limited.body", { duration: model.duration(top.resetsAt - now) })
      : top.runsOutAt !== undefined
        ? f.t("banner.close.body", { percent: Math.floor(top.used + 0.5), duration: model.duration(top.runsOutAt - now) })
        : f.t("banner.close.reset", { percent: Math.floor(top.used + 0.5), duration: model.duration(top.resetsAt - now) });
    return ui.row(
      {
        key: "gu-banner",
        gap: 10,
        pad: 10,
        radius: 8,
        align: "start",
        fill: danger ? "status-danger-bg" : "status-warning-bg",
        border: danger ? "status-danger" : "status-warning",
      },
      [
        ui.icon(danger ? "circle-ban-sign" : "warning", { size: 16, color: danger ? "status-danger" : "status-warning" }),
        ui.col({ gap: 2, grow: 1, shrink: true, minW: 0 }, [
          ui.text(f.t(danger ? "banner.limited" : "banner.close", { window: f.t("window." + top.key + ".adj") }), {
            size: 12,
            weight: "semibold",
            color: "text-strong",
            wrap: true,
          }),
          ui.text(body, { size: 11.5, color: "text-weak", wrap: true }),
        ]),
      ],
    );
  }

  function banner(entry, now) {
    return bannerView(model.viewWindows(entry.info, now), now);
  }

  function limitsView(entry, now, plain) {
    const windows = model.viewWindows(entry.info, now);
    const children = [];
    const bannerNode = bannerView(windows, now);
    if (bannerNode) {
      children.push(bannerNode);
    }
    if (windows.length === 0) {
      children.push(
        ui.text(entry.info === undefined && entry.error === undefined ? f.t("loading") : f.t("none.body"), WEAK, { wrap: true }),
      );
    } else {
      const rows = [];
      for (const w of windows) {
        rows.push(windowRow(w, now));
      }
      // The side panel shows the windows bare on its surface, as Desktop's panel does; the report keeps the card.
      children.push(plain ? ui.col({ w: "full", gap: 18 }, rows) : ui.col(CARD, { gap: 16 }, rows));
    }
    // Console budgets (`info.budgets`): the same rows Desktop's panel and report show.
    const budgets = isTable(entry.info) ? entry.info.budgets : undefined;
    if (isTable(budgets) && vals(budgets).length > 0) {
      const rows = [];
      for (const [i0, b] of vals(budgets).entries()) {
        const used = (b.limit ?? 0) > 0 ? clamp(((b.spent ?? 0) / b.limit) * 100, 0, 100) : 0;
        let label;
        if (b.coverage === "all") {
          label = vals(b.vendors ?? []).join(", ");
        } else {
          const names = [];
          for (const m of vals(b.models ?? [])) {
            names.push(m.name ?? m.modelID ?? "");
          }
          label = names.join(", ");
        }
        if (label === "") {
          label = "—";
        }
        const level = used >= 90 ? 2 : used >= 75 ? 1 : 0;
        rows.push(
          ui.col({ key: "gu-budget-" + String(i0 + 1), gap: 6 }, [
            ui.row({ justify: "between", gap: 12 }, [
              ui.text(label, BODY, { truncate: true, grow: 1, shrink: true, minW: 0 }),
              ui.text(f.t("budget.spent", { spent: f.money(b.spent ?? 0), limit: f.money(b.limit ?? 0) }), NUM),
            ]),
            bar(used, model.levelTone(level), undefined),
            ui.row({ justify: "between" }, [
              ui.box({}),
              ui.text(f.t("resets.in", { duration: model.duration((b.resetsAt ?? now) - now) }), WEAK),
            ]),
          ]),
        );
      }
      children.push(ui.text(f.t("section.budgets"), H2));
      children.push(plain ? ui.col({ w: "full", gap: 16 }, rows) : ui.col(CARD, { gap: 14 }, rows));
    }
    return ui.col({ gap: 12 }, children);
  }

  function connectCard(view) {
    const children = [
      ui.text(f.t("console.title"), H2),
      ui.text(f.t("console.body"), WEAK, { wrap: true }),
      ui.text("1. " + f.t("console.step1"), WEAK, { wrap: true }),
      ui.text("2. " + f.t("console.step2"), WEAK, { wrap: true }),
    ];
    if (!con.secure()) {
      children.push(ui.text(f.t("console.error.insecure"), WEAK, { color: "status-danger", wrap: true }));
    }
    async function submit() {
      if (state.connecting) {
        return;
      }
      state.connecting = true;
      state.consoleError = undefined;
      changed.Fire();
      const result = await con.connect(keyEditor.Text());
      state.connecting = false;
      if (result.ok) {
        keyEditor.SetText("");
        state.source = "console";
      } else {
        state.consoleError = result.error ?? "server";
      }
      changed.Fire();
    }
    children.push(
      ui.row({ gap: 8, align: "center" }, [
        ui.field({
          key: "gu-console-key",
          editor: keyEditor,
          secure: true,
          placeholder: "oc_sk_…",
          label: f.t("console.key"),
          invalid: state.consoleError !== undefined,
          disabled: state.connecting || !con.secure(),
          grow: 1,
          onSubmit: submit,
        }),
        ui.button({
          key: "gu-console-connect",
          text: f.t("console.connect"),
          variant: "contrast",
          loading: state.connecting,
          disabled: !con.secure(),
          onPress: submit,
        }),
      ]),
    );
    if (state.consoleError !== undefined) {
      children.push(ui.text(f.t("console.error." + state.consoleError), WEAK, { color: "status-danger", wrap: true }));
    }
    children.push(
      ui.row({ gap: 6, align: "center" }, [
        ui.icon("lock", { color: "icon-weak" }),
        ui.text(f.t("console.privacy"), WEAKER, { wrap: true, shrink: true }),
      ]),
    );
    children.push(
      ui.button({
        key: "gu-console-docs",
        text: f.t("console.docs"),
        variant: "ghost",
        size: "small",
        onPress: () => {
          system.OpenExternal(consoleLib.KEYS_DOCS);
        },
      }),
    );
    return ui.col(CARD, { key: "gu-connect" }, children);
  }

  function chartBlock(view, report, series, metric, format, labelOf, providerName) {
    const count = report.count ?? report.starts.length;
    const themeKey = String(theme.IsDark()) + ":" + String(theme.Current().id ?? "");
    // The colour each series resolved to is part of the chart image's identity: a new theme or a
    // different series order must draw again.
    const colorKey = [];
    for (const s of series) {
      colorKey.push(colorFor(s.key));
    }
    const version = `${instance}:${state.localGen}:${source()}:${tostring(report.range)}:${metric}:${themeKey}:${count}:${colorKey.join(",")}:${reportIdentity(report)}`;
    const image = view.Memo("gu-chart-image", version, () => {
      const data = [];
      for (const s of series) {
        data.push({ key: s.key, color: theme.Resolve(colorFor(s.key)), values: s.values });
      }
      const [svg, ticks, top] = chart.svg(data, count, theme.Resolve("border-base"));
      if (state.chartImage !== undefined && state.chartImage !== null) {
        images.Release(state.chartImage);
      }
      state.chartImage = images.FromSvg(svg);
      state.chartTicks = ticks;
      state.chartTop = top;
      return ui.image({ image: state.chartImage, w: "full", h: chart.HEIGHT, fit: "fill", label: f.t("report.total") });
    });
    // Axis labels, top to bottom.
    const tickLabels = [];
    for (let i = state.chartTicks.length - 1; i >= 0; i--) {
      tickLabels.push(ui.text(format(state.chartTicks[i]), WEAKER, { textAlign: "end" }));
    }
    // Nearest sample, as Desktop's chartIndex: the pointer owns the day whose point is closest,
    // so the first and last days take a half-gap and the rest a full one. Equal columns used
    // to select a day while the mark was drawn on another, and the point drifted off the cursor.
    // Leaving a day clears it only if it is still the one showing: the leave of the day just
    // left arrives after the enter of the next, and used to blank the mark under the pointer.
    const hovers = view.Memo("gu-chart-hover", version, () => {
      const cols = [];
      for (let index = 1; index <= count; index++) {
        const grow = count <= 1 ? 1 : index === 1 || index === count ? 0.5 : 1;
        cols.push(
          ui.box({
            key: String(index),
            grow: grow,
            h: "full",
            cursor: "crosshair",
            onHover: (ev) => {
              if (ev.entered) {
                if (state.hover !== index) {
                  state.hover = index;
                  changed.Fire();
                }
              } else if (state.hover === index) {
                state.hover = undefined;
                changed.Fire();
              }
            },
          }),
        );
      }
      return ui.row({ pin: { left: 0, right: 0, top: 0, bottom: 0 } }, cols);
    });
    const overlay = [];
    const hover = state.hover;
    if (hover !== undefined && hover >= 1 && hover <= count) {
      // Same split as the hit cells above: sample index sits at (index - 1) / (count - 1).
      const leftGrow = count <= 1 ? 1 : Math.max(hover - 1, 0.0001);
      const rightGrow = count <= 1 ? 1 : Math.max(count - hover, 0.0001);
      const dashes = [];
      let y = 0;
      let drawn = true;
      while (y < chart.HEIGHT) {
        const span = Math.min(3, chart.HEIGHT - y);
        if (drawn) {
          dashes.push(ui.box({ key: "d" + y, w: 1, h: span, fill: "text-strong", opacity: 0.35 }));
        } else {
          dashes.push(ui.box({ key: "g" + y, w: 1, h: span }));
        }
        y += span;
        drawn = !drawn;
      }
      const marker = [ui.col({ pin: { left: 0, top: 0 }, w: 1 }, dashes)];
      const plotH = chart.HEIGHT - chart.PAD_TOP - chart.PAD_BOTTOM;
      const top = state.chartTop > 0 ? state.chartTop : 1;
      for (const s of series) {
        const py = chart.PAD_TOP + plotH - ((s.values[hover - 1] ?? 0) / top) * plotH;
        marker.push(
          ui.box(
            {
              pin: { left: -5.5, top: py - 6 },
              w: 12,
              h: 12,
              radius: 6,
              fill: "bg-base",
              center: true,
            },
            [ui.box({ w: 8, h: 8, radius: 4, fill: colorFor(s.key) })],
          ),
        );
      }
      overlay.push(
        ui.row({ pin: { left: 0, right: 0, top: 0, bottom: 0 } }, [
          ui.box({ grow: leftGrow }),
          ui.box({ w: 1, h: "full" }, marker),
          ui.box({ grow: rightGrow }),
        ]),
      );
      const lines = [ui.text(labelOf(hover), { size: 11, weight: "medium", color: "text-strong" })];
      for (const s of series) {
        const v = s.values[hover - 1] ?? 0;
        lines.push(
          ui.row({ gap: 6, align: "center" }, [
            ui.box({ w: 6, h: 6, radius: 3, fill: colorFor(s.key) }),
            ui.text(providerName(s.key), { size: 11, color: "text-weak", grow: 1, shrink: true, truncate: true }),
            ui.text(format(v), { size: 11, color: "text-strong", tabular: true }),
          ]),
        );
      }
      overlay.push(
        ui.col(
          {
            pin: { left: 8, top: 8 },
            w: 176,
            pad: 8,
            gap: 3,
            radius: 8,
            fill: "surface-2",
            border: "border-weak",
            shadow: "floating",
          },
          lines,
        ),
      );
    }
    const plot = [image, hovers];
    for (const node of overlay) {
      plot.push(node);
    }
    const axis = [];
    if (count > 0) {
      const picks = [1, Math.floor((count - 1) / 2) + 1, count];
      for (const index of picks) {
        axis.push(ui.text(asciiUpper(labelOf(index)), WEAKER));
      }
    }
    return ui.col({ w: "full", gap: 6 }, [
      ui.row({ w: "full", gap: 8, h: chart.HEIGHT }, [
        ui.col({ w: 52, h: chart.HEIGHT, justify: "between", py: 1, align: "end" }, tickLabels),
        ui.box({ grow: 1, h: chart.HEIGHT }, plot),
      ]),
      ui.row({ w: "full", justify: "between", pl: 60 }, axis),
    ]);
  }

  function tableRow(key, rank, name, cells) {
    const row = [ui.text(rank, WEAKER, { w: 24 }), ui.box({ grow: 1, shrink: true, minW: 0 }, [name])];
    const widths = [90, 64, 72];
    for (const [i0, cell] of cells.entries()) {
      row.push(ui.box({ w: widths[i0] ?? 72, align: "end" }, [cell]));
    }
    return ui.row({ key: key, gap: 10, align: "center", py: 6 }, row);
  }

  function shareBar(share, color) {
    const p = clamp(share, 2, 100);
    return ui.row({ w: "full", h: 3, radius: 2, clip: true }, [
      ui.box({ h: 3, grow: p, fill: color }),
      ui.box({ h: 3, grow: 100 - p + 0.0001 }),
    ]);
  }

  function render(view, _props) {
    const now = system.Now();
    ensure();
    const dir = directory();
    const entry = limits.want(dir, Limits.FAST);
    const src = source();
    const consoleConnected = con.connected();
    // The export counts whole UTC days: no past-24-hours view.
    if (src === "console" && state.range === "day") {
      state.range = "week";
    }
    const [models, providers] = catalog();
    function pricing(providerID, id) {
      return rm.priceOf(models, providerID, id);
    }
    const valuation = rm.valuation(src, pricing);
    function modelName(providerID, id) {
      for (const m of models) {
        if (m.providerID === providerID && m.id === id) {
          return m.name ?? id;
        }
      }
      return id;
    }
    function providerName(id) {
      if (id === "other") {
        return f.t("report.other");
      } else if (id === rm.OPENCODE) {
        return f.t("provider.opencode");
      }
      for (const p of providers) {
        if (p.id === id) {
          return p.name ?? id;
        }
      }
      return id;
    }

    const metric = state.view === "cost" ? "cost" : "tokens";
    // Desktop's report writes compact units in capitals (1.51B, 82.1M); its panel keeps them lower case.
    function compactUpper(value) {
      const text = f.compact(value);
      const m = /^(.*?)([kmbt])$/.exec(text);
      return m ? m[1] + asciiUpper(m[2]) : text;
    }
    const format = metric === "cost" ? f.money : compactUpper;
    const report = src === "console" ? (consoleConnected ? state.consoleReports[exportRange() ?? ""] : undefined) : state.localReport;
    const loading = src === "console" ? state.consoleLoading : state.localLoading;

    // Header controls.
    const rangeOptions = [];
    for (const r of src === "console" ? ["week", "month", "quarter"] : ["day", "week", "month", "quarter"]) {
      rangeOptions.push({ value: r, label: f.t("report.range." + r) });
    }
    const controlRow = [
      segmented(
        view,
        "gu-source",
        src,
        [
          { value: "local", label: f.t("report.source.local") },
          { value: "console", label: f.t("report.source.console") },
        ],
        (v) => {
          state.source = v;
        },
      ),
      segmented(view, "gu-range", state.range, rangeOptions, (v) => {
        state.range = v;
      }),
      segmented(
        view,
        "gu-view",
        state.view,
        [
          { value: "cost", label: f.t("report.view.cost") },
          { value: "tokens", label: f.t("report.view.tokens") },
          { value: "limits", label: f.t("report.view.limits") },
        ],
        (v) => {
          state.view = v;
        },
      ),
      ui.iconButton({
        key: "gu-refresh",
        icon: "refresh",
        label: f.t("refresh"),
        help: f.t("refresh"),
        disabled: loading,
        onPress: refresh,
      }),
    ];
    // The bar ends with the open-in-Console arrow, as Desktop's does (`gr-bar`).
    const usageURL = isTable(entry.info) && isTable(entry.info.workspace) ? entry.info.workspace.usageURL : undefined;
    if (typeof usageURL === "string") {
      controlRow.push(
        ui.iconButton({
          key: "gu-open-console-bar",
          icon: "outline-arrow-up-right",
          label: f.t("console"),
          help: f.t("console"),
          onPress: () => {
            system.OpenExternal(usageURL);
          },
        }),
      );
    }
    const controls = ui.row({ gap: 8, wrap: true, align: "center" }, controlRow);

    const body = [];
    // Desktop's breadcrumb under the description (`report.tsx` header): Usage / OpenCode Go / workspace.
    const workspace = isTable(entry.info) ? entry.info.workspace : undefined;
    const crumbs = [
      ui.text(f.t("report.title"), WEAK),
      ui.text("/", WEAKER),
      ui.text(f.t("report.breadcrumb.provider"), BODY, { weight: "medium" }),
    ];
    if (workspace) {
      crumbs.push(ui.text("/", WEAKER));
      crumbs.push(ui.text(workspace.name ?? workspace.id, WEAK, { truncate: true }));
    }
    body.push(ui.row({ w: "full", gap: 6, align: "center" }, crumbs));
    body.push(controls);
    // Desktop's filter bar ends in a hairline (`styles.css .gr-bar` border-bottom).
    body.push(ui.divider());

    if (state.view === "limits") {
      body.push(limitsView(entry, now));
    } else {
      const bannerNode = banner(entry, now);
      if (bannerNode) {
        body.push(bannerNode);
      }
      if (src === "console" && !consoleConnected) {
        body.push(connectCard(view));
      }
      if (src === "console" && consoleConnected && state.consoleError !== undefined) {
        body.push(
          ui.col(CARD, { fill: "status-danger-bg", border: "status-danger" }, [
            ui.text(f.t("console.failed"), H2),
            ui.text(f.t("console.error." + state.consoleError), WEAK, { wrap: true }),
          ]),
        );
      }
      if (src === "console" && consoleConnected && !report && state.consoleLoading) {
        body.push(ui.shimmer(f.t("console.loading"), WEAK));
      }
      if (src === "local" && state.localFailed) {
        body.push(ui.text(f.t("stats.error"), WEAK));
      } else if (report) {
        const whole = report.whole;
        const sum = rm.totals(whole, valuation);
        const count = report.count ?? report.starts.length;
        const series = rm.providerSeries(report.perDay, count, metric, valuation);
        // The provider a model row wears: its series colour, or the neutral "other" slot.
        const charted = {};
        for (const s of series) {
          charted[s.key] = true;
        }
        const hourly = src === "local" && report.range === "day";
        const i18n = ctx.GetService("I18n");
        // `index` is a 1-based bucket number.
        function labelOf(index) {
          const from = report.starts[index - 1];
          if (from === undefined || from === null) {
            return "";
          }
          if (hourly) {
            return i18n.Date(from, "time");
          }
          // Console buckets are UTC days: noon UTC names the same calendar day in any zone within 12 h.
          return i18n.Date(src === "console" ? from + DAY / 2 : from, "monthDay");
        }

        const sub =
          src === "console"
            ? f.t("report.requests", { count: whole.steps ?? 0 }) + " · " + f.t("report.people", { count: whole.sessions ?? 0 })
            : f.t("report.sessions", { count: whole.sessions ?? 0 }) + " · " + f.t("report.prompts", { count: whole.prompts ?? 0 });
        const chartTitle =
          src === "console" && metric === "cost"
            ? f.t("report.chart.charged.daily")
            : f.t("report.chart." + metric + "." + (hourly ? "hourly" : "daily"));
        // The legend only names the chart's series: provider totals, shares and values are
        // already in the headline and the Totals.
        const legend = [];
        for (const s of series) {
          legend.push(
            ui.row({ key: s.key, gap: 6, align: "center" }, [
              ui.box({ w: 8, h: 8, radius: 4, fill: colorFor(s.key) }),
              ui.text(providerName(s.key), WEAK),
            ]),
          );
        }
        body.push(
          ui.col(BLOCK, { opacity: loading ? 0.6 : 1 }, [
            ui.metric({
              value: metric === "cost" ? sum.value : sum.processed,
              text: format(metric === "cost" ? sum.value : sum.processed),
              size: 46,
              weight: "semibold",
              color: "text-strong",
            }),
            ui.text(sub, WEAK, { wrap: true }),
          ]),
        );
        body.push(
          ui.col(BLOCK, { w: "full", opacity: loading ? 0.6 : 1 }, [
            ui.row({ w: "full", justify: "between", gap: 24, wrap: true, align: "center" }, [
              ui.text(chartTitle, H2),
              ui.row({ gap: 14, wrap: true }, legend),
            ]),
            chartBlock(view, report, series, metric, format, labelOf, providerName),
          ]),
        );

        // Totals.
        function tile(label, value, hint) {
          return ui.col(BLOCK, { key: label, w: 170, gap: 4, help: hint }, [
            ui.text(label, WEAK),
            ui.text(value, H2, { size: 20, tabular: true }),
          ]);
        }
        body.push(ui.divider());
        body.push(ui.text(f.t("report.totals"), H2));
        // Token counts stay compact in both views. `format` is currency while Cost is selected,
        // and feeding it a token total prints billions of dollars (report.tsx uses compact here).
        const totalTiles = [
          tile(f.t("report.processed"), compactUpper(sum.processed)),
          tile(f.t("report.cached"), compactUpper(sum.cachedInput)),
          tile(f.t("report.uncached"), compactUpper(sum.uncachedInput)),
          tile(f.t("report.output"), compactUpper(sum.output + sum.reasoning)),
          tile(
            f.t(src === "console" ? "report.charged" : "report.value"),
            f.money(sum.value),
            f.t(src === "console" ? "report.charged.hint" : "report.value.hint"),
          ),
          tile(f.t("report.savings"), f.money(sum.savings), f.t("report.savings.hint")),
        ];
        const totalHitRate = rm.cacheHitRate(sum.cachedInput, sum.uncachedInput, sum.cacheWrite);
        if (totalHitRate !== undefined) {
          totalTiles.push(tile(f.t("report.cacheHitRate"), f.percent(totalHitRate), f.t("report.cacheHitRate.hint")));
        }
        body.push(ui.row({ gap: 10, wrap: true }, totalTiles));

        // Tokens by type.
        const parts = [
          { key: "input", value: sum.uncachedInput },
          { key: "cache", value: sum.cachedInput },
          { key: "write", value: sum.cacheWrite },
          { key: "output", value: sum.output },
          { key: "reasoning", value: sum.reasoning },
        ];
        let total = 0;
        for (const p of parts) {
          total += p.value;
        }
        const segs = [];
        const typeLegend = [];
        for (const p of parts) {
          if (p.value > 0) {
            const [fill, alpha] = typeFill(p.key);
            segs.push(
              ui.box({
                key: p.key,
                h: 10,
                grow: (p.value / Math.max(1, total)) * 1000,
                fill: fill,
                opacity: alpha,
                help: f.t("report.type." + p.key) + ": " + f.compact(p.value),
              }),
            );
            typeLegend.push(
              ui.row({ key: p.key, gap: 6, align: "center" }, [
                ui.box({ w: 8, h: 8, radius: 2, fill: fill, opacity: alpha }),
                ui.text(f.t("report.type." + p.key), WEAK),
                ui.text(compactUpper(p.value), BODY, { weight: "medium", tabular: true }),
              ]),
            );
          }
        }
        body.push(ui.divider());
        body.push(ui.text(f.t("report.types"), H2));
        body.push(
          ui.col({ gap: 8 }, [
            ui.row({ h: 10, maxW: 640, radius: 5, clip: true, gap: 2 }, segs),
            ui.row({ gap: 18, wrap: true }, typeLegend),
          ]),
        );

        // Breakdown: by model or by bucket.
        const rows = [];
        const byModel = state.breakdown === "model";
        const nameHeader = byModel ? "report.col.model" : state.range === "day" ? "report.col.hour" : "report.col.day";
        rows.push(
          tableRow("head", "#", ui.text(f.t(nameHeader), WEAKER), [
            ui.text(f.t("report.col.value"), WEAKER, { textAlign: "end" }),
            ui.text(f.t("report.col.share"), WEAKER, { textAlign: "end" }),
            ui.text(f.t("report.col.tokens"), WEAKER, { textAlign: "end" }),
          ]),
        );
        if (byModel) {
          const list = rm.modelRows(whole, valuation);
          const less = (a, b) => {
            if (metric === "cost" && a.value !== b.value) {
              return a.value > b.value;
            }
            return rm.processed(a.tokens) > rm.processed(b.tokens);
          };
          list.sort((a, b) => (less(a, b) ? -1 : less(b, a) ? 1 : 0));
          for (const [i0, row] of list.entries()) {
            const tokens = rm.processed(row.tokens);
            const share = sum.processed > 0 ? (tokens / sum.processed) * 100 : 0;
            const family = row.providerIDs[0] ?? "";
            const providerNames = [];
            for (const id of row.providerIDs) {
              providerNames.push(providerName(id));
            }
            let detail = providerNames.join(" · ");
            const rowHitRate = rm.cacheHitRate(row.tokens.cache.read, row.tokens.input, row.tokens.cache.write);
            if (rowHitRate !== undefined) {
              detail += "  ·  " + f.t("model.cacheHit", { rate: f.percent(rowHitRate) });
            }
            if (row.variants.length > 0) {
              const parts2 = [];
              for (const v of row.variants) {
                parts2.push(asciiUpper(v.name.slice(0, 1)) + v.name.slice(1) + " " + f.whole(v.steps));
              }
              detail += "  ·  " + f.t("model.variants", { list: parts2.join(" · ") });
            }
            const valueText = !row.priced
              ? f.t("report.unpriced")
              : row.free
                ? f.t(src === "console" ? "report.included" : "report.free")
                : f.money(row.value);
            rows.push(
              tableRow(
                row.id,
                String(i0 + 1),
                ui.col({ gap: 3 }, [
                  ui.text(modelName(row.providerID, row.id), BODY, { truncate: true }),
                  ui.text(detail, WEAKER, { truncate: true }),
                  shareBar(share, colorFor(charted[family] ? family : "other")),
                ]),
                [
                  ui.text(valueText, !row.priced || row.free ? NUM_DIM : NUM),
                  ui.text(f.percent(share), NUM_DIM),
                  ui.text(f.compact(tokens), NUM_DIM),
                ],
              ),
            );
          }
        } else {
          const dayRows = [];
          for (let index = 1; index <= count; index++) {
            const bucket = report.perDay[index - 1];
            if (isTable(bucket)) {
              let tokens = 0;
              let value = 0;
              for (const usage of isTable(bucket.models) ? vals(bucket.models) : []) {
                tokens += rm.processed(usage.tokens);
                value += rm.measure(usage, "cost", valuation);
              }
              if (tokens > 0) {
                dayRows.unshift({ index: index, tokens: tokens, value: value });
              }
            }
          }
          for (const [i0, row] of dayRows.entries()) {
            const share = sum.processed > 0 ? (row.tokens / sum.processed) * 100 : 0;
            rows.push(
              tableRow(
                String(row.index),
                String(i0 + 1),
                ui.col({ gap: 3 }, [ui.text(labelOf(row.index), BODY), shareBar(share, SERIES[0])]),
                [
                  ui.text(f.money(row.value), NUM),
                  ui.text(f.percent(share), NUM_DIM),
                  ui.text(f.compact(row.tokens), NUM_DIM),
                ],
              ),
            );
          }
        }
        if (rows.length === 1) {
          rows.push(ui.text(f.t("stats.empty"), WEAK, { py: 8 }));
        }
        body.push(ui.divider());
        body.push(
          ui.row({ justify: "between", align: "center" }, [
            ui.text(f.t("report.breakdown"), H2),
            segmented(
              view,
              "gu-breakdown",
              state.breakdown,
              [
                { value: "model", label: f.t("report.by.model") },
                { value: "day", label: f.t(state.range === "day" ? "report.by.hour" : "report.by.day") },
              ],
              (v) => {
                state.breakdown = v;
              },
            ),
          ]),
        );
        body.push(ui.col(BLOCK, { gap: 0 }, rows));

        // Tools (this computer only: the export has none).
        const tools = whole.tools;
        if (isTable(tools) && tools.mode !== "none" && isTable(tools.totals)) {
          const totals = tools.totals;
          const calls = totals.calls ?? 0;
          const rate = calls > 0 ? f.decimal(((totals.succeeded ?? 0) / calls) * 100, 1) : "100";
          const toolRows = [
            tableRow("head", "", ui.text(f.t("report.col.tool"), WEAKER), [
              ui.text(f.t("report.col.calls"), WEAKER, { textAlign: "end" }),
              ui.text(f.t("report.col.success"), WEAKER, { textAlign: "end" }),
              ui.text(f.t("report.col.failed"), WEAKER, { textAlign: "end" }),
            ]),
          ];
          const usage = tools.mode === "detail" && isTable(tools.usage) ? [...vals(tools.usage)] : [];
          usage.sort((a, b) => {
            const ca = a.calls ?? 0;
            const cb = b.calls ?? 0;
            return ca > cb ? -1 : cb > ca ? 1 : 0;
          });
          const top = Math.max(1, usage[0] ? usage[0].calls ?? 1 : 1);
          for (const tool of usage) {
            const c = tool.calls ?? 0;
            const p50 = tool.durationP50;
            const p50Text =
              typeof p50 === "number"
                ? p50 >= 1000
                  ? f.decimal(p50 / 1000, 1) + "s"
                  : String(Math.floor(p50 + 0.5)) + "ms"
                : "—";
            toolRows.push(
              tableRow(
                tostring(tool.name),
                "",
                ui.col({ gap: 3 }, [
                  ui.row({ gap: 8 }, [
                    ui.text(tostring(tool.name), BODY, { mono: true, truncate: true, grow: 1 }),
                    ui.text(p50Text, WEAKER, { help: f.t("report.col.p50") }),
                  ]),
                  shareBar((c / top) * 100, SERIES[0]),
                ]),
                [
                  ui.text(f.whole(c), NUM),
                  ui.text(c > 0 ? f.decimal(((tool.succeeded ?? 0) / c) * 100, 1) + "%" : "—", NUM_DIM),
                  ui.text(
                    f.whole(tool.failed ?? 0),
                    (tool.failed ?? 0) > 0 ? { size: 12, color: "status-danger", tabular: true, textAlign: "end" } : NUM_DIM,
                  ),
                ],
              ),
            );
          }
          body.push(ui.divider());
          body.push(
            ui.row({ justify: "between", align: "center" }, [
              ui.text(f.t("section.tools"), H2),
              ui.text(f.t("tools.calls", { calls: f.whole(calls), rate: rate }), WEAK),
            ]),
          );
          body.push(ui.col(BLOCK, { gap: 0 }, toolRows));
        }

        // Note.
        let note = f.t(src === "console" ? "report.note.console" : "report.note");
        note += " " + f.t("stat.days", { count: whole.activeDays ?? 0 });
        if ((whole.streak ?? 0) > 1) {
          note += " · " + f.t("stat.streak", { count: whole.streak });
        }
        body.push(ui.text(note, WEAKER, { wrap: true }));
        if (src === "console") {
          body.push(
            ui.row({}, [
              ui.button({
                key: "gu-console-disconnect",
                text: f.t("console.disconnect"),
                variant: "ghost",
                size: "small",
                onPress: () => {
                  con.disconnect();
                  clear(state.consoleReports);
                  state.consoleKey = "";
                  changed.Fire();
                },
              }),
            ]),
          );
        }
      } else if (loading) {
        body.push(ui.shimmer(f.t("console.loading"), WEAK));
      }

      // The limits strip: one line per window, a press opens the limits view.
      const windows = model.viewWindows(entry.info, now);
      if (windows.length > 0) {
        const parts = [];
        for (const w of windows) {
          parts.push(
            ui.row({ key: w.key, gap: 6, align: "center" }, [
              ui.text(f.t("window." + w.key), WEAK),
              ui.text(w.limited ? f.t("pace.limited") : f.t("used", { percent: Math.floor(w.used + 0.5) }), BODY, {
                weight: "medium",
                color: w.level >= 2 ? "status-danger" : w.level === 1 ? "status-warning" : "text-base",
              }),
              ui.text(f.t("resets.in", { duration: model.duration(w.resetsAt - now) }), WEAKER),
            ]),
          );
        }
        body.push(ui.divider());
        body.push(
          ui.row(
            {
              key: "gu-limits-strip",
              gap: 18,
              wrap: true,
              pad: 10,
              radius: 8,
              fill: "surface-1",
              hover: "surface-hover",
              role: "button",
              label: f.t("report.view.limits"),
              onPress: () => {
                state.view = "limits";
                changed.Fire();
              },
            },
            parts,
          ),
        );
      }
    }

    // Display options: what the session-header chips, the title-bar pill and the sidebar block show.
    const prefs = display.Get();
    const bottom = bottomPrefs.Get();
    function setDisplay(patch) {
      const next = {};
      for (const k of Object.keys(prefs)) {
        next[k] = prefs[k];
      }
      for (const [k, v] of Object.entries(patch)) {
        next[k] = v;
      }
      display.Set(next);
    }
    const usedOrLeft = [
      { value: "used", label: f.t("display.used") },
      { value: "remaining", label: f.t("display.remaining") },
    ];
    body.push(
      ui.settingsList({ key: "gu-display-chip", title: f.t("display.chip") }, [
        ui.settingsRow(
          { id: "show-stats-chip", title: f.t("display.showStatsChip"), description: f.t("display.showStatsChip.description") },
          ui.switch({
            key: "gu-show-stats-chip",
            checked: model.prefShown(prefs, "showStatsChip"),
            label: f.t("display.showStatsChip"),
            onChange: (ev) => {
              setDisplay({ showStatsChip: ev.checked === true });
            },
          }),
        ),
        ui.settingsRow(
          { id: "show-quota-chip", title: f.t("display.showQuotaChip"), description: f.t("display.showQuotaChip.description") },
          ui.switch({
            key: "gu-show-quota-chip",
            checked: model.prefShown(prefs, "showQuotaChip"),
            label: f.t("display.showQuotaChip"),
            onChange: (ev) => {
              setDisplay({ showQuotaChip: ev.checked === true });
            },
          }),
        ),
        ui.settingsRow(
          { id: "display", title: f.t("display.chipShows"), description: f.t("display.chipShows.description") },
          ui.select({
            key: "gu-chip-shows",
            value: prefs.chip,
            options: usedOrLeft,
            onChange: (ev) => {
              setDisplay({ chip: ev.value });
            },
          }),
        ),
        ui.settingsRow(
          { id: "number", title: f.t("display.number"), description: f.t("display.number.description") },
          ui.select({
            key: "gu-chip-number",
            value: prefs.number ?? "monthly",
            options: [
              { value: "monthly", label: f.t("display.number.monthly") },
              { value: "short", label: f.t("display.number.short") },
            ],
            onChange: (ev) => {
              setDisplay({ number: ev.value });
            },
          }),
        ),
      ]),
    );
    body.push(
      ui.settingsList({ key: "gu-display-titlebar", title: f.t("display.titlebar") }, [
        ui.settingsRow(
          {
            id: "show-quota-titlebar",
            title: f.t("display.showQuotaTitlebar"),
            description: f.t("display.showQuotaTitlebar.description"),
          },
          ui.switch({
            key: "gu-show-quota-titlebar",
            checked: model.prefShown(prefs, "showQuotaTitlebar"),
            label: f.t("display.showQuotaTitlebar"),
            onChange: (ev) => {
              setDisplay({ showQuotaTitlebar: ev.checked === true });
            },
          }),
        ),
      ]),
    );
    // The sidebar quota rows follow the host's sidebar.footer block; when the slot was rejected,
    // only the Usage dialog settings stay visible.
    const quotaRows = [];
    if (deps.showBottom) {
      quotaRows.push(
        ui.settingsRow(
          { id: "quota", title: f.t("sidebar.showQuota"), description: f.t("display.showQuota.description") },
          ui.switch({
            key: "gu-show-quota",
            checked: bottom.showQuota !== false,
            label: f.t("sidebar.showQuota"),
            onChange: (ev) => {
              bottomPrefs.Set({ showQuota: ev.checked === true });
            },
          }),
        ),
      );
      quotaRows.push(
        ui.settingsRow(
          { id: "quota-shows", title: f.t("display.sidebarShows"), description: f.t("display.sidebarShows.description") },
          ui.select({
            key: "gu-sidebar-shows",
            value: prefs.sidebar,
            options: usedOrLeft,
            disabled: bottom.showQuota === false,
            onChange: (ev) => {
              setDisplay({ sidebar: ev.value });
            },
          }),
        ),
      );
    }
    quotaRows.push(
      ui.settingsRow(
        { id: "details", title: f.t("display.details"), description: f.t("display.details.description") },
        ui.button({
          key: "gu-open-builtin",
          text: f.t("chip.details"),
          size: "small",
          onPress: () => {
            commands.Run("usage.view");
          },
        }),
      ),
    );
    body.push(
      ui.settingsList(
        {
          key: "gu-display-bottom",
          title: deps.showBottom ? f.t("display.sidebar") : f.t("section.limits"),
        },
        quotaRows,
      ),
    );

    // Read the signals so the page redraws as they fire.
    const _ = changed.Version() + limits.changed.Version() + display.Version() + bottomPrefs.Version();
    return ui.col({ gap: 14, pb: 24 }, body);
  }

  function csvEscape(value) {
    const text = String(value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  // The loaded report as CSV: one row per bucket with its processed tokens, value and steps.
  function buildCsv() {
    const src = source();
    const report = currentReport();
    if (!report) {
      return undefined;
    }
    const [models] = catalog();
    const valuation = rm.valuation(src, (providerID, id) => rm.priceOf(models, providerID, id));
    const count = report.count ?? report.starts.length;
    const lines = ["bucket,tokens,value_usd,steps"];
    for (let index = 1; index <= count; index++) {
      const bucket = report.perDay[index - 1];
      let tokens = 0;
      let value = 0;
      let steps = 0;
      if (isTable(bucket)) {
        steps = bucket.steps ?? 0;
        for (const usage of isTable(bucket.models) ? vals(bucket.models) : []) {
          tokens += rm.processed(usage.tokens);
          value += rm.measure(usage, "cost", valuation);
        }
      }
      const start = report.starts[index - 1];
      const label =
        typeof start === "number" && Number.isFinite(start)
          ? new Date(Math.floor(start / 1000) * 1000).toISOString()
          : String(index);
      lines.push([csvEscape(label), String(Math.round(tokens)), value.toFixed(4), String(steps)].join(","));
    }
    return lines.join("\n") + "\n";
  }

  async function exportCsv() {
    if (typeof app.WriteDataFileAsync !== "function" || typeof system.Reveal !== "function") {
      return;
    }
    const csv = buildCsv();
    if (csv === undefined) {
      return;
    }
    const rel = "usage-report-" + source() + "-" + state.range + ".csv";
    try {
      const result = await app.WriteDataFileAsync(rel, csv, { createDirs: true });
      if (result && result.ok) {
        system.Reveal(app.PluginDataDir() + "/" + rel);
      }
    } catch (err) {
      // The file could not be written: leave the report as it is.
    }
  }

  function renderActions(view) {
    const _ = changed.Version() + limits.changed.Version();
    const entry = limits.peek(directory());
    const url = isTable(entry.info) && isTable(entry.info.workspace) ? entry.info.workspace.usageURL : undefined;
    const actions = [];
    if (typeof url === "string") {
      actions.push(
        ui.button({
          key: "gu-open-console",
          text: f.t("console"),
          icon: "outline-arrow-up-right",
          variant: "ghost",
          size: "small",
          onPress: () => {
            system.OpenExternal(url);
          },
        }),
      );
    }
    if (typeof app.WriteDataFileAsync === "function" && typeof system.Reveal === "function") {
      actions.push(
        ui.button({
          key: "gu-export-csv",
          text: f.t("report.exportCsv"),
          variant: "ghost",
          size: "small",
          disabled: currentReport() === undefined,
          onPress: exportCsv,
        }),
      );
    }
    if (actions.length === 0) {
      return undefined;
    }
    if (actions.length === 1) {
      return actions[0];
    }
    return ui.row({ key: "gu-report-actions", gap: 6, align: "center" }, actions);
  }

  return { render: render, renderActions: renderActions, changed: changed, refresh: refresh, limitsView: limitsView, banner: banner };
};

module.exports = M;
