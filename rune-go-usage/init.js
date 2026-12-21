// Go usage+ for OpenCode Rune: what the built-in Usage plugin (a "View usage" dialog with the Go allowance and
// Console budgets, plus model-picker badges) does not show. Ported from opencode-go-usage (OpenCode Desktop).
//
// - session.header: the session statistics chip (tok/s; turns, LLM/tool time, TTFT and TPS in a popover);
// - session.header: the Go quota chip (the tighter of 5-hour/weekly as a ring, used or remaining);
// - sidebar.footer: the Go quota block above the sidebar footer, as Desktop mounts it;
// - Settings: the usage report (local stats or the Console export, charts, breakdowns, tools, pace) and the
//   display preferences.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const model = require("./model");
const Limits = require("./limits");
const SS = require("./sessionstats");
const util = require("./util");
const Report = require("./report");
const CompactLatch = require("./compactlatch");

const CHIP_TEXT = Object.freeze({ size: 12, color: "text-muted", tabular: true, noWrap: true });
const ROW_LABEL = Object.freeze({ size: 12, color: "text-weak" });
const ROW_VALUE = Object.freeze({ size: 12, color: "text-strong", tabular: true, textAlign: "end" });

function isTable(value) {
  return typeof value === "object" && value !== null;
}

function vals(t) {
  if (Array.isArray(t)) {
    return t;
  }
  return isTable(t) ? Object.values(t) : [];
}

// "YYYY-MM-DD" of a UTC day (os.date("!%Y-%m-%d") in the Luau).
function utcDate(ms) {
  return new Date(Math.floor(ms / 1000) * 1000).toISOString().slice(0, 10);
}


module.exports = plugin.defineWindow((ctx) => {
  const f = util.new(ctx);
  const sessions = ctx.GetService("Sessions");
  const system = ctx.GetService("System");
  const popover = ctx.GetService("Popover");
  const layout = ctx.GetService("Layout");
  const commands = ctx.GetService("Commands");
  const store = ctx.GetService("Store");
  const server = ctx.GetService("Server");

  // What the header chip and the sidebar block show; the defaults are what Desktop's version showed.
  // Visibility switches are read with `model.prefShown`, so a store saved before they existed keeps them on.
  const display = store.Value("displayPreferences", {
    chip: "remaining",
    sidebar: "remaining",
    number: "monthly",
    showStatsChip: true,
    showQuotaChip: true,
    showQuotaTitlebar: true,
  });
  // A store of its own: `sidebarPreferences` held the bottom strip's switch, a surface this panel no
  // longer has, and an explicit false there would hide the new block.
  const bottomPrefs = store.Value("sidebarQuota", { showQuota: true });

  const limits = Limits.new(ctx);
  const statsStore = SS.newStore(ctx);
  // Contract numbers are not capabilities: the fork keeps `Layout.OpenSession` as its signal for
  // fork-only fields (`PopoverSpec.surface` and `TitlebarItemView.variant`).
  let forkHost = false;
  try {
    forkHost = typeof layout.OpenSession === "function";
  } catch (err) {
    forkHost = false;
  }
  // A plugin popover is bare unless `PopoverSpec.surface` asks for the host's card, and official Rune
  // has no such field: its popovers draw no frame at all. There the plugin draws the app's card
  // itself; the fork asks the host, so the glass and the elevation stay the app's.
  function popoverCard(content) {
    if (forkHost) {
      return content;
    }
    return ui.box({ radius: 12, border: "border-weak", fill: "surface-1", shadow: "floating" }, [content]);
  }
  // A calm clock for the reset countdowns: one redraw every 30 seconds, stopped as the plugin goes away.
  const clock = ctx.CreateSignal();
  // Holds the header chips compact briefly so a narrow window cannot flip them back and forth. Its redraw
  // rides the clock signal, which both header chips read.
  const compactLatch = CompactLatch.createCompactLatch({
    now: () => Date.now(),
    schedule: setTimeout,
    cancel: clearTimeout,
    onChange: () => {
      clock.Fire();
    },
  });
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
    compactLatch.dispose();
  });
  task.spawn(async () => {
    while (!disposed) {
      await task.wait(30);
      if (!disposed) {
        clock.Fire();
      }
    }
  });

  // Official 1.22 has the sidebar.footer slot. If a host rejects the contribution, the sidebar
  // quota settings stay hidden instead of breaking the rest of the plugin.
  let hasQuotaStrip = false;
  try {
    ctx.AddSlot({ id: "sidebar", at: "sidebar.footer", render: renderSidebarQuota });
    hasQuotaStrip = true;
  } catch (err) {
    hasQuotaStrip = false;
  }
  const report = Report.new(ctx, { fmt: f, limits: limits, display: display, bottom: bottomPrefs, showBottom: hasQuotaStrip });

  function openReport() {
    layout.OpenSettings("report");
  }

  function refreshQuota() {
    const dir = routedDir() ?? "";
    task.spawn(async () => {
      await limits.refresh(dir);
    });
  }

  function routedDir() {
    const routed = sessions.Routed();
    return routed ? routed.directory ?? undefined : undefined;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Session statistics chip

  // Returns [stats, turn] where turn is the newest settled assistant turn summary.
  function statsFor(sessionId) {
    const s = sessions.Get(sessionId);
    if (!s) {
      return [undefined, undefined];
    }
    return statsStore.get(s.serverId, sessionId, s.messagesVersion);
  }

  function countsText(stats) {
    return f.t("stats.counts", { turns: stats.turns, steps: stats.steps });
  }

  function renderStatsChip(view, props) {
    const _ = statsStore.changed.Version() + clock.Version() + display.Version();
    if (!model.prefShown(display.Get(), "showStatsChip")) {
      return undefined;
    }
    const sessionId = props.sessionId;
    if (!sessionId) {
      return undefined;
    }
    const [stats, turn] = statsFor(sessionId);
    if (!stats || stats.steps === 0) {
      return undefined;
    }
    const compact = compactLatch.resolve("stats:" + sessionId, props.compact === true);
    const recent = turn ? turn.recentTps ?? turn.turnTps : undefined;
    const shown = recent !== undefined ? recent : SS.sessionTps(stats);
    const counts = countsText(stats);
    const key = "gu-stats-" + sessionId;
    const label = shown !== undefined ? counts + " · " + f.tps(shown) : counts;
    const helpLines = [label];
    if (turn) {
      helpLines.push(f.t("stats.recent") + ": " + f.tps(turn.recentTps));
      helpLines.push(f.t("stats.turnAvg") + ": " + f.tps(turn.turnTps));
      helpLines.push(f.t("stats.turnOutput") + ": " + f.t("stats.tokens", { tokens: f.compact(turn.outputTokens) }));
      helpLines.push(f.t("stats.peak") + ": " + f.tps(turn.peakTps));
    }
    // The icon always leads: a one-step turn has no speed history, and a tiny chart in the header read as noise.
    const children = [ui.icon("gauge", { color: "icon-weak" })];
    if (!compact) {
      // "999.9 tok/s" at size 12 tabular is about 11 * 7 pt: a minimum-width end-aligned slot keeps the
      // chip from changing width as the value ticks, and still grows for a longer figure instead of running
      // over the icon.
      children.push(
        shown !== undefined
          ? ui.row({ minW: 77, shrink: false, justify: "end", align: "center" }, [
              ui.text(f.tps(shown), CHIP_TEXT, { color: "text-muted", textAlign: "end" }),
            ])
          : ui.text(counts, CHIP_TEXT, { color: "text-muted" }),
      );
    }
    // The slot's root element takes the slot's own id, so the anchor (keyed) element sits inside a wrapper.
    return ui.row({ align: "center" }, [
      ui.row(
        {
          key: key,
          gap: 6,
          px: 8,
          h: 28,
          radius: 6,
          align: "center",
          hover: "surface-hover",
          press: "surface-press",
          role: "button",
          focusable: true,
          label: label,
          help: helpLines.join("\n"),
          onPress: () => {
            popover.Toggle({ id: "stats", anchorKey: key, triggerKey: key, side: "bottom", align: "end", data: { sessionId: sessionId } });
          },
        },
        children,
      ),
    ]);
  }

  // A label that may wrap on a narrow popover or panel, and a value that never does: the two share the
  // row instead of running past its edge, which is how the counts and the TPS figures used to get clipped.
  function detailRow(label, value) {
    return ui.row({ key: label, gap: 12, justify: "between" }, [
      ui.text(label, { size: 12, color: "text-weak", wrap: true, grow: 1, shrink: true, minW: 0 }),
      ui.text(value, { size: 12, color: "text-strong", tabular: true, textAlign: "end", noWrap: true }),
    ]);
  }

  function metricCell(key, label, value) {
    return ui.col({ key: key, gap: 3, grow: 1, minW: 0 }, [
      ui.text(label, { size: 11, color: "text-weak", truncate: true }),
      ui.text(value, { size: 12, weight: "semibold", color: "text-strong", tabular: true, noWrap: true }),
    ]);
  }

  // The newest settled turn as one integrated block (no card of its own; the popover is the card): a small
  // "Recent speed" label with the icon, the figure large, the per-step chart beside it, then the turn's
  // average, output and peak in three columns.
  function turnHero(turn) {
    // A chart needs a shape: under five points it is a bare diagonal, so the figure stands alone instead.
    const trend = turn.trendSpeeds && turn.trendSpeeds.length >= 5 ? turn.trendSpeeds : undefined;
    const spark = trend ? sparkline(trend, 120, 36, "gu-spark", f.t("stats.recent")) : undefined;
    const figure = ui.col({ gap: 2, grow: 1, minW: 0 }, [
      ui.row({ gap: 6, align: "center" }, [
        ui.icon("gauge", { color: "icon-weak" }),
        ui.text(f.t("stats.recent"), { size: 12, color: "text-weak", truncate: true }),
      ]),
      ui.row({ gap: 6, align: "end" }, [
        ui.text(f.decimal(turn.recentTps, 1), { size: 30, weight: "semibold", color: "text-strong", tabular: true, noWrap: true, lineHeight: 34 }),
        ui.text(f.t("stats.tpsUnit"), { size: 13, color: "text-weak", pb: 5 }),
      ]),
    ]);
    return ui.col({ key: "gu-turn", gap: 12 }, [
      ui.row({ gap: 12, align: "end" }, spark !== undefined ? [figure, spark] : [figure]),
      ui.row({ gap: 12, align: "start" }, [
        metricCell("turn-avg", f.t("stats.avgShort"), f.tps(turn.turnTps)),
        metricCell("turn-output", f.t("stats.outputShort"), f.t("stats.tokens", { tokens: f.compact(turn.outputTokens) })),
        metricCell("turn-peak", f.t("stats.peak"), f.tps(turn.peakTps)),
      ]),
    ]);
  }

  // The statistics on their own: the popover frames them and the side panel sets them under its own
  // "This session" heading. With a settled turn the hero leads (its label names the block); without one a
  // quiet title does. The session totals follow as plain label/value rows.
  function statsContent(stats, turn, withTitle) {
    const rows = [];
    if (stats.llmMs > 0) {
      rows.push(detailRow(f.t("stats.llm"), SS.formatDuration(stats.llmMs)));
    }
    if (stats.toolMs > 0) {
      rows.push(detailRow(f.t("stats.tool"), SS.formatDuration(stats.toolMs)));
    }
    if (stats.ttftSteps > 0) {
      rows.push(detailRow(f.t("stats.ttftShort"), SS.formatDuration(stats.ttftMs / stats.ttftSteps)));
    }
    const sessionTps = SS.sessionTps(stats);
    if (sessionTps !== undefined) {
      rows.push(detailRow(f.t("stats.tpsShort"), f.tps(sessionTps)));
    }
    rows.push(detailRow(f.t("stats.turnsSteps"), f.t("stats.turnsStepsValue", { turns: stats.turns, steps: stats.steps })));
    const children = [];
    if (turn) {
      children.push(turnHero(turn));
      children.push(ui.divider());
    } else if (withTitle) {
      children.push(
        ui.row({ gap: 6, align: "center", shrink: true, minW: 0 }, [
          ui.icon("gauge", { color: "icon-weak" }),
          ui.text(f.t("stats.title"), { size: 12, color: "text-weak", truncate: true }),
        ]),
      );
    }
    children.push(ui.col({ gap: 6 }, rows));
    return ui.col({ gap: 12 }, children);
  }

  function renderStatsPopover(_view, props) {
    const sessionId = isTable(props.data) ? props.data.sessionId : undefined;
    if (typeof sessionId !== "string") {
      return undefined;
    }
    const [stats, turn] = statsFor(sessionId);
    const _ = statsStore.changed.Version();
    if (!stats) {
      return popoverCard(ui.col({ pad: 12 }, [ui.shimmer(f.t("stats.title"), ROW_LABEL)]));
    }
    return popoverCard(ui.col({ pad: 14 }, [statsContent(stats, turn, true)]));
  }

  // -------------------------------------------------------------------------------------------------------------
  // Go quota chip

  function resetText(resetsAt, now) {
    const left = resetsAt - now;
    return left < 60_000 ? f.t("resets.soon") : f.t("resets.in", { duration: model.duration(left) });
  }

  function shownText(w, mode) {
    if (w.limited) {
      return f.t("pace.limited");
    }
    return f.t(mode === "used" ? "used" : "left", { percent: Math.floor(model.shownPercent(w, mode) + 0.5) });
  }

  // Desktop's 16px ring (chip.tsx `Ring`): a track, the short window's share as an arc from twelve o'clock and,
  // in the centre, the monthly share as a small pie. Drawn as SVG so it looks as it did, not as a loading spinner.
  const theme = ctx.GetService("Theme");
  const images = ctx.GetService("Images");
  const ringCache = {};
  let ringCount = 0;

  // Returns [rgb, opacity].
  function rgbOpacity(color, alpha) {
    const hex = theme.Resolve(color);
    const rgb = hex.slice(0, 7);
    let a = 1;
    if (hex.length >= 9) {
      const pair = hex.slice(7, 9);
      a = (/^[0-9a-fA-F]+$/.test(pair) ? parseInt(pair, 16) : 255) / 255;
    }
    return [rgb, a * alpha];
  }

  function levelInk(level) {
    if (level >= 2) {
      return rgbOpacity("status-danger", 1);
    } else if (level === 1) {
      return rgbOpacity("status-warning", 1);
    }
    return rgbOpacity("text-base", 0.62);
  }

  function fmt(n) {
    let s = n.toFixed(3);
    s = s.replace(/0+$/, "");
    s = s.replace(/\.$/, "");
    return s;
  }

  function sectorPath(cx, cy, r, percent) {
    const share = Math.min(Math.max(percent, 0), 100) / 100;
    if (share <= 0) {
      return "";
    }
    if (share >= 1) {
      return `M${fmt(cx)} ${fmt(cy - r)}A${fmt(r)} ${fmt(r)} 0 1 1 ${fmt(cx)} ${fmt(cy + r)}A${fmt(r)} ${fmt(r)} 0 1 1 ${fmt(cx)} ${fmt(cy - r)}Z`;
    }
    const angle = share * 2 * Math.PI;
    const x = cx + r * Math.sin(angle);
    const y = cy - r * Math.cos(angle);
    return `M${fmt(cx)} ${fmt(cy)}L${fmt(cx)} ${fmt(cy - r)}A${fmt(r)} ${fmt(r)} 0 ${share > 0.5 ? 1 : 0} 1 ${fmt(x)} ${fmt(y)}Z`;
  }

  function ringImage(percent, level, inner) {
    const size = 16;
    const c = 8;
    const r = c - 1;
    const circ = 2 * Math.PI * r;
    const [track, trackA] = rgbOpacity("text-base", 0.09);
    const [ink, inkA] = levelInk(level);
    const p = Math.min(Math.max(percent, 0), 100);
    const parts = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" fill="none">`,
      `<circle cx="${c}" cy="${c}" r="${r}" stroke="${track}" stroke-opacity="${fmt(trackA)}" stroke-width="2"/>`,
    ];
    if (p > 0) {
      parts.push(
        `<circle cx="${c}" cy="${c}" r="${r}" stroke="${ink}" stroke-opacity="${fmt(inkA)}" stroke-width="2" stroke-linecap="round" stroke-dasharray="${fmt(circ)} ${fmt(circ)}" stroke-dashoffset="${fmt(circ * (1 - p / 100))}" transform="rotate(-90 ${c} ${c})"/>`,
      );
    }
    if (inner) {
      const dot = Math.max(2, r - 3.25);
      const [dotInk, dotA] = levelInk(inner.level);
      parts.push(`<circle cx="${c}" cy="${c}" r="${fmt(dot)}" fill="${track}" fill-opacity="${fmt(trackA)}"/>`);
      const d = sectorPath(c, c, dot, inner.percent);
      if (d !== "") {
        parts.push(`<path d="${d}" fill="${dotInk}" fill-opacity="${fmt(dotA)}"/>`);
      }
    }
    parts.push("</svg>");
    const svg = parts.join("");
    let id = ringCache[svg];
    if (id === undefined) {
      if (ringCount >= 24) {
        for (const old of Object.values(ringCache)) {
          images.Release(old);
        }
        for (const k of Object.keys(ringCache)) {
          delete ringCache[k];
        }
        ringCount = 0;
      }
      id = images.FromSvg(svg);
      if (id !== undefined && id !== null) {
        ringCache[svg] = id;
        ringCount += 1;
      }
    }
    return id;
  }

  // Per-step speed sparkline for the session card and the header chip, drawn by the host's chart
  // (`ui.chart kind: "sparkline"`). Non-positive samples are still dropped; with none there is no chart.
  function sparkline(speeds, width, height, key, label) {
    const values = [];
    if (Array.isArray(speeds)) {
      for (const v of speeds) {
        if (typeof v === "number" && Number.isFinite(v) && v > 0) {
          values.push(v);
        }
      }
    }
    if (values.length < 2) {
      return undefined;
    }
    const props = {
      kind: "sparkline",
      series: [{ values: values, color: "text-base" }],
      w: width,
      h: height,
      height: height,
      shrink: false,
      label: label,
    };
    if (key !== undefined) {
      props.key = key;
    }
    return ui.chart(props);
  }

  function renderQuotaChip(view, props) {
    const _ = display.Version();
    if (!model.prefShown(display.Get(), "showQuotaChip")) {
      return undefined;
    }
    const compact = compactLatch.resolve("quota:" + (props.sessionId ?? ""), props.compact === true);
    return renderQuotaChipView(view, props, compact);
  }

  function renderQuotaChipView(view, props, compact, placeholder) {
    const entry = limits.want(props.directory ?? routedDir(), Limits.SLOW);
    const _ = limits.changed.Version() + clock.Version() + display.Version();
    const now = system.Now();
    const windows = model.viewWindows(entry.info, now);
    const [short, month] = model.chipReadings(windows);
    if (!short) {
      if (!placeholder) {
        return undefined;
      }
      // An empty track while the first reading loads (or after a failed one): the titlebar keeps its
      // pill mounted, so the reading shows as soon as it lands.
      const empty = ringImage(0, 0, undefined);
      return ui.row({ align: "center" }, [
        ui.row(
          {
            key: "gu-quota-" + (props.sessionId ?? ""),
            px: 8,
            h: 28,
            radius: 6,
            align: "center",
            role: "button",
            label: f.t("chip.title"),
            help: entry.error !== undefined ? f.t("error.title") : f.t("chip.title"),
          },
          [
            empty !== undefined && empty !== null
              ? ui.image({ image: empty, w: 16, h: 16 })
              : ui.progressCircle({ percentage: 0, size: 16, strokeWidth: 2 }),
          ],
        ),
      ]);
    }
    const prefs = display.Get();
    const mode = prefs.chip ?? "remaining";
    const numbered = prefs.number === "short" ? short : month ?? short;
    const limited = short.limited || (month !== undefined && month.limited);
    const level = Math.max(short.level, month ? month.level : 0);
    const text = limited
      ? f.t("chip.limited")
      : f.t(mode === "used" ? "chip.label" : "chip.labelLeft", { percent: Math.floor(model.shownPercent(numbered, mode) + 0.5) });
    const summary = [f.t("chip.title")];
    for (const w of windows) {
      summary.push(f.t("window." + w.key) + ": " + shownText(w, mode) + " · " + resetText(w.resetsAt, now));
    }
    const key = "gu-quota-" + (props.sessionId ?? "");
    const ring = ringImage(
      model.shownPercent(short, mode),
      short.level,
      month ? { percent: model.shownPercent(month, mode), level: month.level } : undefined,
    );
    const children = [
      ring !== undefined && ring !== null
        ? ui.image({ image: ring, w: 16, h: 16 })
        : ui.progressCircle({
            percentage: model.shownPercent(short, mode),
            size: 16,
            strokeWidth: 2,
            progress: model.levelColor(short.level),
          }),
    ];
    if (!compact) {
      children.push(
        ui.text(text, CHIP_TEXT, { color: level >= 2 ? "status-danger" : level === 1 ? "status-warning" : "text-muted" }),
      );
    }
    return ui.row({ align: "center" }, [
      ui.row(
        {
          key: key,
          gap: 6,
          px: 8,
          h: 28,
          radius: 6,
          align: "center",
          hover: "surface-hover",
          press: "surface-press",
          role: "button",
          focusable: true,
          label: f.t("chip.title"),
          help: summary.join("\n"),
          onPress: () => {
            popover.Toggle({ id: "quota", anchorKey: key, triggerKey: key, side: "bottom", align: "end", data: { directory: props.directory } });
          },
        },
        children,
      ),
    ]);
  }

  function renderQuotaPopover(view, props) {
    const dir = (isTable(props.data) ? props.data.directory : undefined) ?? routedDir();
    const entry = limits.want(dir, Limits.SLOW);
    const _ = limits.changed.Version() + clock.Version() + display.Version();
    const now = system.Now();
    const mode = display.Get().chip ?? "remaining";
    const rows = [];
    for (const w of model.viewWindows(entry.info, now)) {
      const shown = model.shownPercent(w, mode);
      rows.push(
        ui.col({ key: w.key, gap: 4 }, [
          ui.row({ justify: "between", gap: 16 }, [
            ui.text(f.t("window." + w.key), ROW_LABEL, { color: "text-base" }),
            ui.text(shownText(w, mode), ROW_VALUE, {
              color: w.level >= 2 ? "status-danger" : w.level === 1 ? "status-warning" : "text-strong",
            }),
          ]),
          ui.progressBar({ w: "full", value: Math.max(shown, 0), max: 100, tone: model.levelTone(w.level), height: 4 }),
          ui.row({ justify: "between", gap: 16 }, [
            ui.text(f.t("pace." + w.pace), { size: 11, color: "text-weaker" }),
            ui.text(resetText(w.resetsAt, now), { size: 11, color: "text-weaker" }),
          ]),
        ]),
      );
    }
    return popoverCard(
      ui.col({ pad: 12, gap: 10, minW: 260 }, [
        ui.text(f.t("chip.title"), { size: 13, weight: "semibold", color: "text-strong" }),
        ui.col({ gap: 10 }, rows),
        ui.row({ gap: 6, justify: "end" }, [
          ui.button({
            key: "gu-quota-details",
            text: f.t("chip.details"),
            variant: "ghost-muted",
            size: "small",
            onPress: () => {
              popover.Close();
              // The built-in Usage plugin's dialog: the full allowance and budgets.
              if (!commands.Run("usage.view")) {
                openReport();
              }
            },
          }),
          ui.button({
            key: "gu-quota-report",
            text: f.t("chip.report"),
            variant: "neutral",
            size: "small",
            onPress: () => {
              popover.Close();
              openReport();
            },
          }),
        ]),
      ]),
    );
  }

  // -------------------------------------------------------------------------------------------------------------
  // Sidebar quota (Desktop's sidebar block above the footer)

  // Official 1.22 has the `sidebar.footer` slot; its props carry the workspace folder.

  // Desktop's sidebar quota (sidebar.tsx): a heading with what the numbers mean, then one line per window, the
  // tightest window's reset beside its number. Above the sidebar's footer, where Desktop mounted it.
  function renderSidebarQuota(view, props) {
    const _ = limits.changed.Version() + clock.Version() + display.Version() + bottomPrefs.Version();
    // Shown unless the user turned it off: an older store that never held the key keeps its default.
    if (bottomPrefs.Get().showQuota === false) {
      return undefined;
    }
    const entry = limits.want(props.directory ?? routedDir(), Limits.SLOW);
    const now = system.Now();
    const windows = model.viewWindows(entry.info, now);
    if (windows.length === 0) {
      return undefined;
    }
    const mode = display.Get().sidebar ?? "remaining";
    const most = model.tightest(windows);
    const rows = [
      ui.row({ key: "head", gap: 6, justify: "between", align: "end", mb: 2 }, [
        ui.text(f.t("sidebar.title"), { size: 12, weight: "semibold", color: "text-base" }),
        ui.text(f.t(mode === "used" ? "sidebar.used" : "sidebar.remaining"), { size: 12, color: "text-weak" }),
      ]),
    ];
    for (const w of windows) {
      const tone = model.usedTone(w);
      const right = [];
      // Desktop puts the tightest window's reset beside its number, the number last (`sidebar.tsx`).
      if (most && most.key === w.key) {
        const left = w.resetsAt - now;
        right.push(
          ui.text(left > 0 ? f.t("sidebar.resets", { duration: model.duration(left) }) : f.t("sidebar.resetsSoon"), {
            size: 12,
            color: "text-weak",
            truncate: true,
            shrink: true,
            textAlign: "end",
          }),
        );
      }
      right.push(
        ui.text(String(Math.floor(model.shownPercent(w, mode) + 0.5)) + "%", {
          size: 12,
          weight: "semibold",
          tabular: true,
          textAlign: "end",
          minW: 30,
          color: tone === "danger" ? "status-danger" : tone === "warning" ? "status-warning" : "text-strong",
        }),
      );
      rows.push(
        ui.row({ key: w.key, gap: 8, justify: "between", align: "center" }, [
          ui.text(f.t("sidebar." + w.key), { size: 12, color: "text-weak", noWrap: true }),
          ui.row({ gap: 8, align: "center", justify: "end", shrink: true }, right),
        ]),
      );
    }
    return ui.col(
      {
        key: "gu-sidebar-quota",
        w: "full",
        gap: 4,
        px: 8,
        pt: 8,
        pb: 4,
        radius: 6,
        hover: "surface-hover",
        role: "button",
        label: f.t("chip.title"),
        onPress: () => {
          layout.TogglePanel("usage");
        },
      },
      rows,
    );
  }

  // -------------------------------------------------------------------------------------------------------------
  // Contributions

  ctx.AddSlot({ id: "stats", at: "session.header", order: -20, render: renderStatsChip });
  ctx.AddSlot({ id: "quota", at: "session.header", order: -10, render: renderQuotaChip });
  // The compact quota pill at the titlebar's end stays visible outside a session too. Reuses the
  // header chip render in its compact form, using the slot's workspace folder, and follows its own
  // visibility switch instead of the session-header quota chip's.
  ctx.AddSlot({
    id: "quota-titlebar",
    at: "titlebar.end",
    render: (view, props) => {
      const _ = display.Version();
      if (!model.prefShown(display.Get(), "showQuotaTitlebar")) {
        return undefined;
      }
      return renderQuotaChipView(view, { directory: props.directory, sessionId: props.sessionId }, true, true);
    },
  });
  // Rune caches the whole titlebar as one region and rebuilds it only when its inputs change: the
  // theme, zoom, the sidebar opening or closing, and what the titlebar items of plugins read in
  // `show`. What a `titlebar.end` slot reads is not among them, so the pill drawn at start (before
  // the first reading) stayed until the sidebar was toggled. This item is never shown: its `show`
  // reads what the pill reads, which puts those signals among the titlebar's inputs, so a new
  // reading rebuilds the titlebar and the slot with it. `alwaysInTitlebar` keeps it a titlebar
  // input in the sidebar layout too.
  try {
    ctx.AddTitlebarItem({
      id: "quota-refresh",
      alwaysInTitlebar: true,
      show: () => {
        const _ = limits.changed.Version() + clock.Version() + display.Version();
        limits.want(routedDir(), Limits.SLOW);
        return undefined;
      },
    });
  } catch (err) {
    // Host without titlebar items: the pill still shows after the titlebar's next rebuild.
  }
  const statsSpec = { id: "stats", title: f.t("stats.title"), width: 320, render: renderStatsPopover };
  const quotaSpec = { id: "quota", title: f.t("chip.title"), width: 300, render: renderQuotaPopover };
  if (forkHost) {
    // The app's popover card and material, as Desktop's Popover draws them. Fork-only: official
    // Rune has no `surface` field, so there `popoverCard` draws the card instead (above).
    statsSpec.surface = true;
    quotaSpec.surface = true;
  }
  ctx.AddPopover(statsSpec);
  ctx.AddPopover(quotaSpec);

  const reportEntries = [
    { id: "display", title: f.t("display.title"), keywords: "chip header used remaining monthly weekly bottom usado restante mensual semanal barra" },
  ];
  if (hasQuotaStrip) {
    reportEntries.push({ id: "quota", title: f.t("sidebar.showQuota") });
  }
  ctx.AddSettingsPage({
    id: "report",
    title: f.t("report.nav"),
    description: f.t("report.description"),
    icon: "usage",
    entries: reportEntries,
    render: report.render,
    renderActions: report.renderActions,
  });

  ctx.AddCommand({
    id: "report",
    title: f.t("command.report"),
    description: f.t("report.description"),
    keywords: "usage report tokens cost chart opencode go console informe uso coste grafico",
    run: openReport,
  });
  ctx.AddCommand({
    id: "refresh",
    title: f.t("command.refresh"),
    keywords: "opencode go usage limits quota refresh uso limites cuota actualizar",
    run: refreshQuota,
  });
  if (forkHost) {
    // Fork only: Rune draws this as a round icon at the foot of the left sidebar. The
    // official app keeps the report in Settings and the command palette instead.
    ctx.AddTitlebarItem({
      id: "usage",
      show: () => {
        const item = { label: f.t("report.nav"), title: f.t("command.report"), icon: "usage" };
        item.variant = "icon";
        return item;
      },
      run: openReport,
    });
  }
  // Session row menu: open the usage panel for that session.
  try {
    ctx.AddMenuItem({
      menu: "session.row",
      id: "session-usage",
      order: 40,
      title: f.t("menu.sessionUsage"),
      icon: "usage",
      run: (sessionId) => {
        layout.OpenPanel("usage", { sessionId: sessionId });
      },
    });
  } catch (err) {
    // Host without the session.row menu.
  }
  // Composer "+" menu: reuse the report and quota refresh actions.
  try {
    ctx.AddMenuItem({
      menu: "composer.add",
      id: "composer-report",
      order: 40,
      title: f.t("menu.usageReport"),
      icon: "usage",
      run: openReport,
    });
  } catch (err) {
    // Host without the composer.add menu.
  }
  try {
    ctx.AddMenuItem({
      menu: "composer.add",
      id: "composer-refresh-quota",
      order: 41,
      title: f.t("menu.refreshQuota"),
      icon: "refresh",
      run: refreshQuota,
    });
  } catch (err) {
    // Host without the composer.add menu.
  }

  // -------------------------------------------------------------------------------------------------------------
  function usageModelName(providerID, id) {
    const dir = routedDir();
    const q = dir ? "?location%5Bdirectory%5D=" + server.EncodeUri(dir) : "";
    const models = server.Resource("/api/model" + q, 1);
    const list = models.json && isTable(models.json.data) ? vals(models.json.data) : [];
    for (const m of list) {
      if (m.id === id && (m.providerID === providerID || providerID === "")) {
        return m.name ?? id;
      }
    }
    return id;
  }

  function usageTile(label, value, hint) {
    const kids = [
      ui.text(label, { size: 11, color: "text-weak" }),
      ui.text(value, { size: 15, weight: "semibold", color: "text-strong", tabular: true }),
    ];
    if (hint !== undefined) {
      kids.push(ui.text(hint, { size: 10, color: "text-weaker" }));
    }
    return ui.col({ gap: 2, grow: 1, shrink: true, minW: 0 }, kids);
  }

  function usageTokens(data) {
    const t = data.tokens ?? {};
    const cache = t.cache ?? {};
    // Desktop's panel legend (styles.css .gu-legend): input is the text colour at 70 %, output the
    // accent, reasoning the accent at 45 %, and cache read an outlined swatch.
    // The bar carries the fresh tokens only: panel.tsx's tokenParts() is input, output and reasoning,
    // and the cache read is a legend swatch on its own. Putting the cache in the bar made its traffic
    // (tens of times the fresh tokens) swallow the rest.
    const parts = [
      { key: "input", label: f.t("tokens.input"), color: "text-strong", alpha: 0.7, value: t.input ?? 0 },
      { key: "output", label: f.t("tokens.output"), color: "status-info", alpha: 1, value: t.output ?? 0 },
      { key: "reasoning", label: f.t("tokens.reasoning"), color: "status-info", alpha: 0.45, value: t.reasoning ?? 0 },
    ];
    const segments = [];
    const legend = [];
    function legendRow(part) {
      return ui.row({ key: part.key, gap: 6, align: "center", help: part.help }, [
        ui.box({
          w: 8,
          h: 8,
          radius: 2,
          fill: part.color,
          opacity: part.alpha,
          border: part.outline ? "text-weaker" : undefined,
        }),
        ui.text(part.label, { size: 11, color: "text-weak", grow: 1, shrink: true }),
        ui.text(f.compact(part.value), { size: 11, color: "text-strong", tabular: true }),
      ]);
    }
    for (const part of parts) {
      segments.push(
        ui.box({
          key: part.key,
          h: 8,
          grow: Math.max(part.value, 0.0001),
          fill: part.color,
          opacity: part.alpha,
        }),
      );
      legend.push(legendRow(part));
    }
    legend.push(
      legendRow({
        key: "cache",
        label: f.t("tokens.cache"),
        color: "surface-3",
        alpha: 1,
        outline: true,
        value: cache.read ?? 0,
        help: f.t("tokens.cacheHint"),
      }),
    );
    return ui.col({ gap: 6 }, [
      ui.text(f.t("section.tokens"), { size: 11, weight: "semibold", color: "text-weak" }),
      ui.row({ w: "full", h: 8, radius: 4, clip: true, gap: 2 }, segments),
      ui.col({ gap: 3 }, legend),
    ]);
  }

  function usageModels(data) {
    if (!isTable(data.models) || vals(data.models).length === 0) {
      return undefined;
    }
    const groups = {};
    const order = [];
    for (const entry of vals(data.models)) {
      const id = entry.model.id;
      // 同一个模型 id 可能来自不同提供商，按 提供商 + 模型 分组，避免被合并成一行
      const key = (entry.model.providerID ?? "") + "\n" + id;
      let group = groups[key];
      if (!group) {
        group = { key: key, id: id, providerID: entry.model.providerID, steps: 0, fresh: 0, cache: 0, tokens: 0, name: undefined };
        groups[key] = group;
        order.push(key);
      }
      const t = entry.tokens ?? {};
      const cache = t.cache ?? {};
      group.steps += entry.steps ?? 0;
      group.fresh += (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0);
      group.cache += (cache.read ?? 0) + (cache.write ?? 0);
      // Every token the provider processed, as report-model.ts's `processed()`: a cache read is
      // billed usage too. Ranking by fresh tokens alone put a free stealth model that re-sends
      // ~450 k-token contexts above the model that really handles the most traffic.
      group.tokens += (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0) + (cache.read ?? 0) + (cache.write ?? 0);
      group.name = group.name ?? entry.model.name ?? undefined;
    }
    // Most processed tokens first, the row's own number: steps break a tie, then the id.
    order.sort((a, b) => {
      const left = groups[a];
      const right = groups[b];
      if (left.tokens !== right.tokens) {
        return left.tokens > right.tokens ? -1 : 1;
      }
      if (left.steps !== right.steps) {
        return left.steps > right.steps ? -1 : 1;
      }
      return a < b ? -1 : a > b ? 1 : 0;
    });
    const peak = Math.max(1, groups[order[0]].tokens);
    const rows = [];
    for (const key of order) {
      const group = groups[key];
      const name = group.name ?? usageModelName(group.providerID, group.id);
      rows.push(
        ui.col(
          {
            key: key,
            gap: 3,
            help: f.t("model.breakdown", { fresh: f.compact(group.fresh), cache: f.compact(group.cache) }),
          },
          [
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.text(name, { size: 12, color: "text-base", grow: 1, shrink: true, truncate: true }),
              ui.text(f.compact(group.tokens), { size: 11, color: "text-strong", tabular: true }),
            ]),
            ui.progressBar({
              key: "gu-model-bar-" + key,
              w: "full",
              value: (group.tokens / peak) * 100,
              max: 100,
              tone: "accent",
              height: 3,
            }),
            ui.text(
              f.t("model.steps", { count: group.steps }) +
                (group.cache > 0 ? " · " + f.t("model.cache", { value: f.compact(group.cache) }) : ""),
              { size: 10, color: "text-weaker" },
            ),
          ],
        ),
      );
    }
    return ui.col({ gap: 8 }, [
      ui.text(f.t("section.models"), { size: 11, weight: "semibold", color: "text-weak" }),
      ui.col({ gap: 8 }, rows),
    ]);
  }

  // 本会话的用量与统计：Token 构成、模型分布、费用和耗时；全局用量在设置页的用量报告里
  function sessionUsageContent(stats, turn) {
    const t = stats.tokens ?? { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } };
    const fresh = (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0);
    const tiles = ui.col({ gap: 10 }, [
      ui.row({ gap: 10 }, [
        usageTile(f.t("stat.turns"), f.whole(stats.turns ?? 0)),
        usageTile(f.t("stat.steps"), f.whole(stats.steps ?? 0)),
      ]),
      ui.row({ gap: 10 }, [
        usageTile(f.t("stat.tokens"), f.compact(fresh)),
        usageTile(f.t("stat.cost"), f.money(stats.cost ?? 0)),
      ]),
    ]);
    const children = [tiles, usageTokens({ tokens: t })];
    const models = usageModels({ models: stats.models ?? [] });
    if (models) {
      children.push(models);
    }
    children.push(statsContent(stats, turn, false));
    return ui.col({ w: "full", gap: 14 }, children);
  }

  // The "Go usage" side panel (Desktop's UsagePanel): the Go windows with their pace, this session's statistics,
  // and the way to the report. A tab in the session's side region, opened with Ctrl+Alt+U as before.

  function panelSection(title, body) {
    return ui.col({ gap: 8 }, [ui.text(title, { size: 12, weight: "semibold", color: "text-weak" }), body]);
  }

  function renderPanel(view, props) {
    const entry = limits.want(props.directory ?? routedDir(), Limits.SLOW);
    const _ = limits.changed.Version() + clock.Version();
    const now = system.Now();
    let updated = undefined;
    if (entry.updatedAt !== undefined) {
      const ago = now - entry.updatedAt;
      updated = ago < 60_000 ? f.t("updated.now") : f.t("updated", { ago: model.duration(ago) });
    }
    const workspace = isTable(entry.info) ? entry.info.workspace : undefined;
    const usageURL = workspace ? workspace.usageURL : undefined;
    const workspaceLine = workspace
      ? ui.text(f.t("header.workspace", { name: workspace.name ?? workspace.id }), { size: 11, color: "text-weak", truncate: true })
      : undefined;
    const consoleButton = usageURL
      ? ui.iconButton({
          key: "gu-panel-console",
          icon: "outline-arrow-up-right",
          label: f.t("console"),
          help: f.t("console"),
          variant: "ghost",
          onPress: () => {
            system.OpenExternal(usageURL);
          },
        })
      : undefined;
    const children = [
      ui.row({ gap: 10, align: "center" }, [
        ui.icon("status", { color: "icon-base" }),
        ui.col({ gap: 1, grow: 1, shrink: true, minW: 0 }, [
          ui.text(f.t("panel.go"), { size: 14, weight: "semibold", color: "text-strong", truncate: true }),
          workspaceLine,
        ]),
        consoleButton,
        ui.iconButton({
          key: "gu-panel-refresh",
          icon: "refresh",
          label: f.t("refresh"),
          help: f.t("refresh"),
          variant: "ghost",
          disabled: entry.loading,
          onPress: async () => {
            await limits.refresh(props.directory ?? routedDir() ?? "");
          },
        }),
      ]),
      ui.divider(),
      panelSection(f.t("section.limits"), report.limitsView(entry, now, true)),
    ];
    if (props.sessionId) {
      // 本会话统计：放在限额下面，不再重复设置页里已有的全局用量
      const [sessionStats, turn] = statsFor(props.sessionId);
      const _ = statsStore.changed.Version();
      children.push(ui.divider());
      children.push(
        panelSection(
          f.t("section.session"),
          sessionStats ? sessionUsageContent(sessionStats, turn) : ui.shimmer(f.t("stats.title"), ROW_LABEL),
        ),
      );
    }
    children.push(ui.divider());
    children.push(
      ui.row({ gap: 8, wrap: true }, [
        ui.button({ key: "gu-panel-report", text: f.t("command.report"), variant: "neutral", size: "small", onPress: openReport }),
        ui.button({
          key: "gu-panel-details",
          text: f.t("chip.details"),
          variant: "ghost",
          size: "small",
          onPress: () => {
            commands.Run("usage.view");
          },
        }),
      ]),
    );
    if (updated !== undefined) {
      children.push(ui.text(updated, { size: 11, color: "text-weaker" }));
    }
    // The built-in panels' shape (sources/panel.luau): a full-height column holding one that grows
    // into the pane and scrolls its content, so a long report scrolls instead of being clipped.
    return ui.col({ key: "gu-panel", w: "full", h: "full" }, [
      ui.col({ key: "gu-panel-scroll", w: "full", grow: 1, minH: 0, scrollY: true }, [
        ui.col({ w: "full", pad: 16, gap: 18 }, children),
      ]),
    ]);
  }

  ctx.AddPanel({
    id: "usage",
    title: f.t("panel.go"),
    description: f.t("panel.description"),
    icon: "usage",
    // The New tab card is the menu item below, so the panel's own launcher would list it twice.
    launcher: false,
    // After Tasks (35), before Side chat (90) in the + / New tab list.
    order: 40,
    width: 420,
    mobile: { title: f.t("panel.go"), order: 46, kind: "drawer", icon: "usage" },
    render: renderPanel,
  });
  ctx.AddCommand({
    id: "open",
    title: f.t("command.open"),
    keywords: "opencode go usage limits quota panel uso limites cuota panel",
    bind: "mod+alt+u",
    requiresSession: true,
    run: () => {
      layout.TogglePanel("usage");
    },
  });

  // Title and the open command's shortcut, as the app's own New tab cards. The panel description
  // stays on the panel; a sentence on the card crowds out the shortcut.
  ctx.AddMenuItem({
    menu: "session.panel",
    id: "open",
    order: 40,
    title: f.t("panel.go"),
    icon: "usage",
    keybind: `${ctx.id}.open`,
    opened: (sessionId) => {
      return layout.PanelState("usage", sessionId) !== "closed";
    },
    run: () => {
      layout.OpenPanel("usage");
    },
  });
});
