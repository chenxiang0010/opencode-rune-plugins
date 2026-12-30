// Go usage+ for OpenCode Rune: what the built-in Usage plugin (a "View usage" dialog with the Go allowance and
// Console budgets, plus model-picker badges) does not show. Ported from opencode-go-usage (OpenCode Desktop).
//
// - session.header: the session statistics chip (tok/s; turns, LLM/tool time, TTFT and TPS in a popover);
// - session.header: the Go quota chip (the tighter of 5-hour/weekly as a ring, used or remaining);
// - sidebar.footer: the Go quota block above the sidebar footer, as Desktop mounts it;
// - the same quota surfaces show the Claude plan's limits when OpenCode's Claude Agent is set up (claude.js);
// - Settings: the usage report (local stats or the Console export, charts, breakdowns, tools, pace) and the
//   display preferences.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const model = require("./model");
const Limits = require("./limits");
const Claude = require("./claude");
const GPT = require("./gpt");
const SS = require("./sessionstats");
const util = require("./util");
const Pace = require("./pace");
const Heat = require("./heatmap");
const Report = require("./report");
const CompactLatch = require("./compactlatch");
const PopoverLayout = require("./popoverlayout");
const Plan = require("./plan");

const CHIP_TEXT = Object.freeze({ size: 12, color: "text-muted", tabular: true, noWrap: true });
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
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

module.exports = plugin.defineWindow((ctx) => {
  const f = util.new(ctx);
  const sessions = ctx.GetService("Sessions");
  const composer = ctx.GetService("Composer");
  const system = ctx.GetService("System");
  const popover = ctx.GetService("Popover");
  const layout = ctx.GetService("Layout");
  const commands = ctx.GetService("Commands");
  const store = ctx.GetService("Store");
  const app = ctx.GetService("App");
  const server = ctx.GetService("Server");

  // What the header chip and the sidebar block show; the defaults are what Desktop's version showed.
  // Visibility switches are read with `model.prefShown`, so a store saved before they existed keeps them on.
  const display = store.Value("displayPreferences", {
    chip: "used",
    sidebar: "used",
    number: "monthly",
    showStatsChip: true,
    showQuotaChip: true,
    showQuotaTitlebar: true,
    planName: false,
  });
  // A store of its own: `sidebarPreferences` held the bottom strip's switch, a surface this panel no
  // longer has, and an explicit false there would hide the new block.
  const bottomPrefs = store.Value("sidebarQuota", { showQuota: true });

  const limits = Limits.new(ctx);
  // Off by default: the plan name reads the server's OpenCode account connection, which lists every stored credential.
  const plan = Plan.new(ctx, () => display.Get().planName === true);
  const claude = Claude.new(ctx);
  const gpt = GPT.new(ctx);
  const statsStore = SS.newStore(ctx);
  // Rune's plugin popovers draw no frame: the plugin draws the app's card itself.
  // `width` fixes the card's width and lets it shrink to the room the host leaves, so a scroll inside can take over.
  function popoverCard(content, width) {
    const card = { radius: 12, border: "border-weak", fill: "surface-1", shadow: "floating" };
    if (width !== undefined) {
      return ui.col({ ...card, w: width, shrink: true, minH: 0 }, [content]);
    }
    return ui.box(card, [content]);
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
  let windowVisible = true;
  ctx.Disposing.Connect(() => {
    disposed = true;
    compactLatch.dispose();
    // The host keeps a plugin's images across a reload.
    for (const id of Object.values(ringCache)) {
      images.Release(id);
    }
  });
  // Do not tick or renew limit wants while the host window is hidden; resume when it shows again.
  const visibility = app ? app.VisibilityChanged : undefined;
  if (visibility && typeof visibility.Connect === "function") {
    visibility.Connect((visible) => {
      const next = visible !== false;
      if (next === windowVisible) {
        return;
      }
      windowVisible = next;
      if (windowVisible && !disposed) {
        clock.Fire();
        // The report does not read the clock: wake it so it loads what it skipped while hidden.
        report.changed.Fire();
      }
    });
  }
  task.spawn(async () => {
    while (!disposed) {
      await task.wait(30);
      if (!disposed && windowVisible) {
        clock.Fire();
      }
    }
  });

  // The window's size as the `window.overlay` slot receives it: no service has it. The slot draws nothing. Only a
  // change of the popover's layout redraws it.
  const windowSize = { width: undefined, height: undefined };
  const popoverLayoutChanged = ctx.CreateSignal();
  function quotaPopoverLayout() {
    const _ = popoverLayoutChanged.Version();
    return PopoverLayout.choose(windowSize, layout.Narrow());
  }
  try {
    ctx.AddSlot({
      id: "window-size",
      at: "window.overlay",
      render: (_view, props) => {
        const before = PopoverLayout.choose(windowSize, false);
        windowSize.width = props.width;
        windowSize.height = props.height;
        const after = PopoverLayout.choose(windowSize, false);
        if (before.width !== after.width || before.dense !== after.dense) {
          setTimeout(() => {
            if (!disposed) {
              popoverLayoutChanged.Fire();
            }
          }, 0);
        }
        return undefined;
      },
    });
  } catch (err) {
    // Host without the slot: Layout.Narrow() decides alone.
  }

  // Official 1.22 has the sidebar.footer slot. If a host rejects the contribution, the sidebar
  // quota settings stay hidden instead of breaking the rest of the plugin.
  let hasQuotaStrip = false;
  try {
    ctx.AddSlot({ id: "sidebar", at: "sidebar.footer", render: renderSidebarQuota });
    hasQuotaStrip = true;
  } catch (err) {
    hasQuotaStrip = false;
  }
  const report = Report.new(ctx, { fmt: f, limits: limits, display: display, bottom: bottomPrefs, showBottom: hasQuotaStrip, plan: plan, providers: reportProviders, gptLinked: (dir) => (windowVisible ? gpt.want(dir) : gpt.peek(dir)) !== undefined, visible: () => windowVisible });

  function openReport() {
    layout.OpenSettings("report");
  }

  function refreshQuota() {
    const dir = routedDir() ?? "";
    task.spawn(async () => {
      await Promise.all([limits.refresh(dir), plan.refresh(), claude.refresh(dir), gpt.refresh(dir)]);
    });
  }

  function routedDir() {
    const routed = sessions.Routed();
    return routed ? routed.directory ?? undefined : undefined;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Session statistics chip

  // Returns [stats, turn, rev] where turn is the newest settled assistant turn summary; `rev` changes with the figures.
  function statsFor(sessionId) {
    const s = sessions.Get(sessionId);
    if (!s) {
      return [undefined, undefined, 0];
    }
    return statsStore.get(s);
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
    const [stats, turn, rev] = statsFor(sessionId);
    if (!stats || stats.steps === 0) {
      return undefined;
    }
    const compact = compactLatch.resolve("stats:" + sessionId, props.compact === true);
    // The slot's root element takes the slot's own id and a memo's root takes the memo's, so the anchor (keyed) element
    // sits inside a wrapper of its own: without its key the popover opens with nowhere to be drawn.
    return ui.row({ align: "center" }, [
      view.Memo("gu-stats-chip:" + sessionId, [rev, compact, report.look()].join(":"), () =>
        ui.row({ align: "center" }, [statsChip(sessionId, stats, turn, compact)]),
      ),
    ]);
  }

  function statsChip(sessionId, stats, turn, compact) {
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
    return ui.row(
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
    );
  }

  function metricCell(key, label, value) {
    return ui.col({ key: key, gap: 3, w: 0, grow: 1, shrink: true, minW: 0 }, [
      ui.text(label, { size: 11, color: "text-weak", truncate: true }),
      ui.text(value, { size: 12, weight: "semibold", color: "text-strong", tabular: true, noWrap: true }),
    ]);
  }

  // The newest settled turn: the speed large, a small chart beside it that only hints at the changes, and how it
  // compares with the session's average.
  function turnHero(turn, stats) {
    // A chart needs a shape: under five points it is a bare diagonal, so the figure stands alone instead.
    const trend = turn.trendSpeeds && turn.trendSpeeds.length >= 5 ? turn.trendSpeeds : undefined;
    const spark = trend ? sparkline(trend, 84, 24, "gu-spark", f.t("stats.recent")) : undefined;
    const children = [
      ui.row({ gap: 6, align: "center" }, [
        ui.icon("gauge", { color: "icon-weak" }),
        ui.text(f.t("stats.recent"), { size: 12, color: "text-weak", truncate: true, grow: 1, shrink: true, minW: 0 }),
        ui.text(f.t("stats.counts", { turns: stats.turns, steps: stats.steps }), { size: 11, color: "text-weaker", noWrap: true }),
      ]),
      ui.row({ gap: 12, align: "center", justify: "between" }, [
        ui.row({ gap: 6, align: "end" }, [
          ui.text(f.decimal(turn.recentTps, 0), { size: 30, weight: "semibold", color: "text-strong", tabular: true, noWrap: true, lineHeight: 34 }),
          ui.text(f.t("stats.tpsUnit"), { size: 13, color: "text-weak", pb: 5 }),
        ]),
        ...(spark !== undefined ? [spark] : []),
      ]),
    ];
    const average = SS.sessionTps(stats);
    if (average !== undefined && average > 0) {
      const change = Math.round((turn.recentTps / average - 1) * 100);
      const key = Math.abs(change) < 5 ? "stats.vsSame" : change < 0 ? "stats.vsBelow" : "stats.vsAbove";
      children.push(ui.text(f.t(key, { percent: Math.abs(change) }), { size: 11, color: "text-weak", wrap: true }));
    }
    return ui.col({ key: "gu-turn", gap: 4 }, children);
  }

  // The statistics on their own: the popover frames them and the side panel sets them under its own
  // "This session" heading. Speeds share one row in tok/s; the times and the output follow. The two times are not
  // drawn as shares of one bar: a step's time can include the tools it ran.
  function statsContent(stats, turn, withTitle) {
    const children = [];
    if (turn) {
      children.push(turnHero(turn, stats));
    } else if (withTitle) {
      children.push(
        ui.row({ gap: 6, align: "center", shrink: true, minW: 0 }, [
          ui.icon("gauge", { color: "icon-weak" }),
          ui.text(f.t("stats.title"), { size: 12, color: "text-weak", truncate: true, grow: 1, shrink: true, minW: 0 }),
          ui.text(f.t("stats.counts", { turns: stats.turns, steps: stats.steps }), { size: 11, color: "text-weaker", noWrap: true }),
        ]),
      );
    }
    const speeds = [];
    const average = SS.sessionTps(stats);
    if (turn) {
      speeds.push(metricCell("turn-avg", f.t("stats.cellTurn"), f.decimal(turn.turnTps, 0)));
    }
    if (average !== undefined) {
      speeds.push(metricCell("session-avg", f.t("stats.cellSession"), f.decimal(average, 0)));
    }
    if (turn) {
      speeds.push(metricCell("turn-peak", f.t("stats.peak"), f.decimal(turn.peakTps, 0)));
    }
    if (speeds.length > 0) {
      children.push(ui.row({ gap: 12, align: "start" }, speeds));
    }
    const times = [];
    if (stats.ttftSteps > 0) {
      times.push(metricCell("ttft", f.t("stats.cellFirst"), SS.formatDuration(stats.ttftMs / stats.ttftSteps)));
    }
    if (stats.llmMs > 0) {
      times.push(metricCell("llm", f.t("stats.cellModel"), SS.formatDuration(stats.llmMs)));
    }
    if (stats.toolMs > 0) {
      times.push(metricCell("tools", f.t("stats.cellTools"), SS.formatDuration(stats.toolMs)));
    }
    if (times.length > 0) {
      if (children.length > 0) {
        children.push(ui.divider());
      }
      children.push(ui.row({ gap: 12, align: "start" }, times));
    }
    return ui.col({ gap: 12 }, children);
  }

  function renderStatsPopover(view, props) {
    const sessionId = isTable(props.data) ? props.data.sessionId : undefined;
    if (typeof sessionId !== "string") {
      return undefined;
    }
    const [stats, turn, rev] = statsFor(sessionId);
    const _ = statsStore.changed.Version();
    if (!stats) {
      return popoverCard(ui.col({ pad: 12 }, [ui.shimmer(f.t("stats.title"), ROW_LABEL)]));
    }
    return popoverCard(ui.col({ pad: 14 }, [view.Memo("gu-stats:" + sessionId, rev + ":" + report.look(), () => statsContent(stats, turn, true))]));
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
  const GO_PROVIDER = "opencode-go";
  // OpenCode's own API, free models included: it has no windows of its own, so the header chip shows Go's.
  const ZEN_PROVIDER = "opencode";
  const ringCache = {};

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
    // Whole percentages keep the cache small: the 16 px ring looks the same either way.
    const p = Math.round(Math.min(Math.max(percent, 0), 100));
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
      const d = sectorPath(c, c, dot, Math.round(Math.min(Math.max(inner.percent, 0), 100)));
      if (d !== "") {
        parts.push(`<path d="${d}" fill="${dotInk}" fill-opacity="${fmt(dotA)}"/>`);
      }
    }
    parts.push("</svg>");
    const svg = parts.join("");
    return svgImage(svg);
  }

  // Claude's glyph: one upright bar per window (5 hours, then the week), so its shape alone tells it from Go's ring.
  function barsImage(windows, mode) {
    const width = 5;
    const gap = 2;
    const height = 14;
    const left = (16 - (windows.length * width + (windows.length - 1) * gap)) / 2;
    const [track, trackA] = rgbOpacity("text-base", 0.09);
    const parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">'];
    windows.forEach((w, i) => {
      const x = fmt(left + i * (width + gap));
      const share = Math.min(Math.max(model.shownPercent(w, mode), 0), 100) / 100;
      // A window near its limit keeps a visible stub, so its colour shows even with nothing left.
      const fill = Math.max(share * height, w.level >= 1 ? 2 : 0);
      parts.push(`<rect x="${x}" y="1" width="${width}" height="${height}" rx="1.5" fill="${track}" fill-opacity="${fmt(trackA)}"/>`);
      if (fill > 0) {
        const [ink, inkA] = levelInk(w.level);
        const rx = fmt(Math.min(1.5, fill / 2));
        parts.push(`<rect x="${x}" y="${fmt(1 + height - fill)}" width="${width}" height="${fmt(fill)}" rx="${rx}" fill="${ink}" fill-opacity="${fmt(inkA)}"/>`);
      }
    });
    parts.push("</svg>");
    return svgImage(parts.join(""));
  }

  // GPT's glyph: one horizontal bar per window (5 hours on top, week below), filled from the left, so its shape alone
  // tells it from Go's ring and Claude's upright bars.
  function railsImage(windows, mode) {
    const width = 14;
    const height = 4;
    const [track, trackA] = rgbOpacity("text-base", 0.09);
    const parts = ['<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none">'];
    windows.slice(0, 2).forEach((w, i) => {
      const y = i === 0 ? 2.5 : 9.5;
      const share = Math.min(Math.max(model.shownPercent(w, mode), 0), 100) / 100;
      const fill = Math.max(share * width, w.level >= 1 ? 2 : 0);
      parts.push(`<rect x="1" y="${y}" width="${width}" height="${height}" rx="2" fill="${track}" fill-opacity="${fmt(trackA)}"/>`);
      if (fill > 0) {
        const [ink, inkA] = levelInk(w.level);
        parts.push(`<rect x="1" y="${y}" width="${fmt(fill)}" height="${height}" rx="${fmt(Math.min(2, fill / 2))}" fill="${ink}" fill-opacity="${fmt(inkA)}"/>`);
      }
    });
    parts.push("</svg>");
    return svgImage(parts.join(""));
  }

  // Keeps at most 24 images (Rune allows 32 per plugin) and drops the least recently used one, never one just drawn.
  function svgImage(svg) {
    let id = ringCache[svg];
    if (id !== undefined) {
      delete ringCache[svg];
      ringCache[svg] = id;
      return id;
    }
    const keys = Object.keys(ringCache);
    if (keys.length >= 24) {
      images.Release(ringCache[keys[0]]);
      delete ringCache[keys[0]];
    }
    id = images.FromSvg(svg);
    if (id !== undefined && id !== null) {
      ringCache[svg] = id;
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

  // The 16px glyph of one provider: Go's ring with the month in its centre, Claude's upright bars, or GPT's rails.
  function quotaGlyph(kind, windows, mode) {
    const [short, month] = model.chipReadings(windows);
    const image =
      kind === "claude"
        ? barsImage(windows, mode)
        : kind === "gpt"
          ? railsImage(windows, mode)
          : ringImage(
              model.shownPercent(short, mode),
              short.level,
              month ? { percent: model.shownPercent(month, mode), level: month.level } : undefined,
            );
    return image !== undefined && image !== null
      ? ui.image({ image: image, w: 16, h: 16 })
      : ui.progressCircle({
          percentage: model.shownPercent(short, mode),
          size: 16,
          strokeWidth: 2,
          progress: model.levelColor(short.level),
        });
  }

  // `titlebar`: the pill at the titlebar's end, with Go's and Claude's glyphs and no text.
  function renderQuotaChipView(view, props, compact, titlebar) {
    const dir = props.directory ?? routedDir();
    const entry = windowVisible ? limits.want(dir, Limits.SLOW) : limits.peek(dir);
    const _ = limits.changed.Version() + plan.changed.Version() + clock.Version() + display.Version();
    const now = system.Now();
    const goWindows = model.viewWindows(entry.info, now);
    const [claudeReading, claudeWindows] = claudeFor(dir, now);
    const [gptReading, gptWindows] = gptFor(dir, now);
    // The header chip shows only the provider of the model in use, and nothing for a provider with no limits here.
    // The titlebar pill draws Go and Claude, Go first.
    const provider = titlebar ? undefined : providerInUse(props.sessionId);
    const kindOf = (p) => (p === Claude.PROVIDER ? "claude" : GPT.isProvider(p) ? "gpt" : p === GO_PROVIDER || p === ZEN_PROVIDER ? "go" : undefined);
    if (!titlebar && provider !== undefined && kindOf(provider) === undefined) {
      return undefined;
    }
    const fallback = claudeWindows.length > 0 && goWindows.length === 0 ? Claude.PROVIDER : GO_PROVIDER;
    const kind = titlebar ? (claudeWindows.length > 0 && goWindows.length === 0 ? "claude" : "go") : kindOf(provider ?? fallback);
    const windowsBy = { go: goWindows, claude: claudeWindows, gpt: gptWindows };
    const windows = windowsBy[kind];
    const reading = kind === "claude" ? claudeReading : kind === "gpt" ? gptReading : undefined;
    const [short, month] = model.chipReadings(windows);
    if (!short) {
      if (!titlebar) {
        return undefined;
      }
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
            focusable: true,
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
    const mode = prefs.chip ?? "used";
    const numbered = prefs.number === "short" ? short : month ?? short;
    const limited = short.limited || (month !== undefined && month.limited);
    const level = Math.max(short.level, month ? month.level : 0);
    const prefix = kind === "claude" ? "claude.chip." : kind === "gpt" ? "gpt.chip." : "chip.";
    const titleKey = kind === "claude" ? "claude.title" : kind === "gpt" ? "gpt.title" : "chip.title";
    const percent = Math.floor(model.shownPercent(numbered, mode) + 0.5);
    const text = limited
      ? kind === "go"
        ? f.t("chip.limited", { product: plan.label() })
        : f.t(prefix + "limited")
      : kind === "go"
        ? f.t(mode === "used" ? "chip.labelUsed" : "chip.labelLeft", { product: plan.label(), percent: percent })
        : f.t(prefix + (mode === "used" ? "label" : "labelLeft"), { percent: percent });
    const summary = [f.t(titleKey)];
    for (const w of windows) {
      summary.push(f.t("window." + w.key) + ": " + shownText(w, mode) + " · " + resetText(w.resetsAt, now));
    }
    const note = reading ? providerNote(kind, reading, now) : undefined;
    if (note !== undefined) {
      summary.push(f.t(kind === "gpt" ? "gpt.name" : "claude.name") + ": " + note);
    }
    const key = "gu-quota-" + (props.sessionId ?? "");
    const children = [quotaGlyph(kind, windows, mode)];
    if (titlebar) {
      const otherKind = kind === "claude" ? "go" : "claude";
      if (windowsBy[otherKind].length > 0) {
        children.push(quotaGlyph(otherKind, windowsBy[otherKind], mode));
      }
    }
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
          label: f.t(titleKey),
          help: summary.join("\n"),
          onPress: () => {
            popover.Toggle({ id: "quota", anchorKey: key, triggerKey: key, side: "bottom", align: "end", data: { directory: props.directory } });
          },
        },
        children,
      ),
    ]);
  }

  // -------------------------------------------------------------------------------------------------------------
  // Claude limits (claude.js): shown beside Go where OpenCode's Claude Agent provider is set up

  // Returns [reading, windows].
  function claudeFor(dir, now) {
    const reading = windowVisible ? claude.want(dir) : claude.peek(dir);
    const _ = claude.changed.Version();
    return [reading, reading ? Claude.windows(reading.meters, now) : []];
  }

  // Returns [reading, windows].
  function gptFor(dir, now) {
    const reading = windowVisible ? gpt.want(dir) : gpt.peek(dir);
    const _ = gpt.changed.Version();
    return [reading, reading ? GPT.windows(reading.meters, now) : []];
  }

  // The provider of the model selected in the composer, so the chip changes as soon as another model is picked;
  // for a session the composer is not on, the one it runs with.
  function providerInUse(sessionId) {
    const routed = sessions.Routed();
    const selected = !sessionId || (routed && routed.id === sessionId) ? composer.Model() : undefined;
    if (selected) {
      return selected.providerId;
    }
    const s = sessionId ? sessions.Get(sessionId) : undefined;
    return s ? s.providerId : undefined;
  }

  // Why a provider's numbers are missing or old; undefined while they are current.
  function providerNote(id, reading, now) {
    const old = reading.updatedAt !== undefined && now - reading.updatedAt >= 900_000;
    const parts = [];
    if (reading.error !== undefined && (old || reading.updatedAt === undefined || reading.error !== "network")) {
      parts.push(f.t(id + ".error." + reading.error));
    }
    if (old) {
      parts.push(f.t("updated", { ago: model.duration(now - reading.updatedAt) }));
    }
    return parts.length > 0 ? parts.join(" ") : undefined;
  }

  // Claude and GPT for the report's limits, where each is set up.
  function reportProviders(dir, now) {
    return [
      ["claude", ...claudeFor(dir, now)],
      ["gpt", ...gptFor(dir, now)],
    ]
      .filter(([, reading]) => reading)
      .map(([id, reading, windows]) => ({
        id: id,
        name: f.t(id + ".name"),
        title: f.t(id + ".title"),
        windows: windows,
        note: providerNote(id, reading, now),
      }));
  }

  function providerBody(id, reading, windows, now, mode, dense) {
    const children = dense ? denseRows(windows, now, mode) : quotaRows(windows, now, mode);
    const note = providerNote(id, reading, now);
    if (note !== undefined) {
      children.push(ui.text(note, { size: 11, color: "text-weak", wrap: true, w: "full" }));
    } else if (windows.length === 0) {
      children.push(ui.shimmer(f.t(id + ".loading"), ROW_LABEL));
    }
    return ui.col({ w: "full", gap: dense ? 4 : 10 }, children);
  }

  // One row per window: name and share, bar, pace and reset.
  function quotaRows(windows, now, mode) {
    const rows = [];
    for (const w of windows) {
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
    return rows;
  }

  // The popover's rows in a small window, one line per window as in the sidebar block: name, bar, share, time to the
  // reset. The pace and the full wording are in the tooltip.
  function denseRows(windows, now, mode) {
    return windows.map((w) => {
      const summary = f.t("window." + w.key) + ": " + shownText(w, mode) + " · " + f.t("pace." + w.pace) + " · " + resetText(w.resetsAt, now);
      return ui.row({ key: w.key, w: "full", gap: 8, align: "center", label: summary, help: summary }, [
        ...barCells(w, mode),
        ui.text(model.duration(w.resetsAt - now), { size: 11, color: "text-weaker", tabular: true, textAlign: "end", w: 50, noWrap: true }),
      ]);
    });
  }

  function renderQuotaPopover(view, props) {
    const dir = (isTable(props.data) ? props.data.directory : undefined) ?? routedDir();
    const entry = windowVisible ? limits.want(dir, Limits.SLOW) : limits.peek(dir);
    const _ = limits.changed.Version() + plan.changed.Version() + clock.Version() + display.Version();
    const now = system.Now();
    const mode = display.Get().chip ?? "used";
    const [claudeReading, claudeWindows] = claudeFor(dir, now);
    const [gptReading, gptWindows] = gptFor(dir, now);
    const goWindows = model.viewWindows(entry.info, now);
    const { width, dense } = quotaPopoverLayout();
    const heading = (text, windows) => {
      const title = ui.text(text, { size: 13, weight: "semibold", color: "text-strong" });
      if (!dense || windows.length === 0) {
        return title;
      }
      // What the two figures at the end of each line are.
      return ui.row({ w: "full", gap: 8, justify: "between", align: "center" }, [
        title,
        ui.text(f.t(mode === "used" ? "popover.columnsUsed" : "popover.columnsLeft"), { size: 11, color: "text-weaker", truncate: true, shrink: true, minW: 0, textAlign: "end" }),
      ]);
    };
    const body = [];
    if (goWindows.length > 0 || (!claudeReading && !gptReading)) {
      body.push(
        heading(f.t("chip.title"), goWindows),
        ui.col({ w: "full", gap: dense ? 4 : 10 }, dense ? denseRows(goWindows, now, mode) : quotaRows(goWindows, now, mode)),
      );
    }
    const section = (titleKey, id, reading, windows) => {
      if (!reading) {
        return;
      }
      if (body.length > 0) {
        body.push(ui.divider());
      }
      body.push(heading(f.t(titleKey), windows), providerBody(id, reading, windows, now, mode, dense));
    };
    section("claude.title", "claude", claudeReading, claudeWindows);
    section("gpt.title", "gpt", gptReading, gptWindows);
    const gap = dense ? 6 : 10;
    // The limits scroll when even this layout does not fit; the two actions stay in view under them.
    return popoverCard(
      ui.col({ w: "full", shrink: true, minH: 0 }, [
        ui.col({ key: "gu-quota-scroll", w: "full", shrink: true, minH: 0, scrollY: true }, [
          ui.col({ w: "full", px: 12, pt: 12, gap: gap }, body),
        ]),
        ui.row({ w: "full", px: 12, pt: gap, pb: 12, gap: 6, justify: "end", wrap: true }, [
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
      width,
    );
  }

  // -------------------------------------------------------------------------------------------------------------
  // Sidebar quota (Desktop's sidebar block above the footer)

  // Official 1.22 has the `sidebar.footer` slot; its props carry the workspace folder.

  // Desktop's sidebar quota (sidebar.tsx): one block per provider. Its tooltip says whether the numbers are used or left. Above the sidebar's footer, where Desktop mounted it.
  function renderSidebarQuota(view, props) {
    const _ = limits.changed.Version() + plan.changed.Version() + clock.Version() + display.Version() + bottomPrefs.Version() + gpt.changed.Version();
    // Shown unless the user turned it off: an older store that never held the key keeps its default.
    if (bottomPrefs.Get().showQuota === false) {
      return undefined;
    }
    const sidebarDir = props.directory ?? routedDir();
    const entry = windowVisible ? limits.want(sidebarDir, Limits.SLOW) : limits.peek(sidebarDir);
    const now = system.Now();
    const [, claudeWindows] = claudeFor(props.directory ?? routedDir(), now);
    const [, gptWindows] = gptFor(props.directory ?? routedDir(), now);
    const mode = display.Get().sidebar ?? "used";
    const rows = [
      ...sidebarRows("go", plan.label(), model.viewWindows(entry.info, now), now, mode),
      ...sidebarRows("claude", f.t("claude.name"), claudeWindows, now, mode),
      ...sidebarRows("gpt", f.t("gpt.name"), gptWindows, now, mode),
    ];
    if (rows.length === 0) {
      return undefined;
    }
    return ui.col(
      {
        key: "gu-sidebar-quota",
        w: "full",
        gap: 4,
        px: 8,
        py: 8,
        // The chat area's background, so the block reads apart from the session list above it.
        fill: "bg-base",
        border: "border-weak",
        radius: 8,
        hover: "surface-hover",
        role: "button",
        focusable: true,
        label: f.t("chip.title"),
        help: f.t(mode === "used" ? "sidebar.used" : "sidebar.remaining"),
        onPress: () => {
          layout.TogglePanel("usage");
        },
      },
      rows,
    );
  }

  // A window on one line: short name, bar and share.
  function barCells(w, mode) {
    const shown = model.shownPercent(w, mode);
    return [
      ui.text(f.t("window." + w.key + ".short"), { size: 12, color: "text-weak", noWrap: true, w: 46 }),
      ui.col({ grow: 1, shrink: true, minW: 0 }, [
        // A window near its limit keeps a visible stub, so its colour shows even with nothing left.
        ui.progressBar({ w: "full", value: Math.max(shown, w.level >= 1 ? 3 : 0), max: 100, tone: model.levelTone(w.level), height: 4 }),
      ]),
      ui.text(String(Math.floor(shown + 0.5)) + "%", {
        size: 12,
        weight: "semibold",
        tabular: true,
        textAlign: "end",
        w: 34,
        noWrap: true,
        color: w.level >= 2 ? "status-danger" : w.level === 1 ? "status-warning" : "text-strong",
      }),
    ];
  }

  // One provider in the sidebar block: its name with the tightest window's reset, then one bar per window; nothing
  // without windows.
  function sidebarRows(id, title, windows, now, mode) {
    if (windows.length === 0) {
      return [];
    }
    const most = model.tightest(windows);
    const left = most.resetsAt - now;
    const name = f.t("window." + most.key + ".short");
    const resets = left > 0 ? f.t("sidebar.windowResets", { window: name, duration: model.duration(left) }) : f.t("sidebar.windowResetsSoon", { window: name });
    const rows = [
      ui.row({ key: id + "-head", gap: 8, justify: "between", align: "center", mt: id === "go" ? 0 : 8 }, [
        ui.text(title, { size: 12, weight: "semibold", color: "text-base", noWrap: true }),
        ui.text(resets, { size: 11, color: "text-weaker", truncate: true, shrink: true, minW: 0, textAlign: "end" }),
      ]),
    ];
    for (const w of windows) {
      rows.push(ui.row({ key: id + "-" + w.key, gap: 8, align: "center" }, barCells(w, mode)));
    }
    return rows;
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
        if (windowVisible) {
          limits.want(routedDir(), Limits.SLOW);
        }
        claudeFor(routedDir(), system.Now());
        return undefined;
      },
    });
  } catch (err) {
    // Host without titlebar items: the pill still shows after the titlebar's next rebuild.
  }
  ctx.AddPopover({ id: "stats", title: f.t("stats.title"), width: 320, render: renderStatsPopover });
  ctx.AddPopover({ id: "quota", title: f.t("section.limits"), width: PopoverLayout.WIDTH, render: renderQuotaPopover });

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

  function usageModels(data, cat) {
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

  // -------------------------------------------------------------------------------------------------------------
  // The "Go usage" side panel (Desktop's UsagePanel): the Go windows with their pace, this session's statistics,
  // and the way to the report. A tab in the session's side region, opened with Ctrl+Alt+U as before.

  function panelSection(title, body) {
    return ui.col({ gap: 8 }, [ui.text(title, { size: 12, weight: "semibold", color: "text-weak" }), body]);
  }

  function renderPanel(view, props) {
    const panelDir = props.directory ?? routedDir();
    const entry = windowVisible ? limits.want(panelDir, Limits.SLOW) : limits.peek(panelDir);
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
            const dir = props.directory ?? routedDir() ?? "";
            await Promise.all([limits.refresh(dir), plan.refresh(), claude.refresh(dir), gpt.refresh(dir)]);
          },
        }),
      ]),
      ui.divider(),
      panelSection(f.t("section.limits"), report.limitsView(entry, now, true)),
    ];
    const [claudeReading, claudeWindows] = claudeFor(props.directory ?? routedDir(), now);
    if (claudeReading) {
      children.push(ui.divider());
      children.push(panelSection(f.t("claude.title"), providerBody("claude", claudeReading, claudeWindows, now, display.Get().chip ?? "used")));
    }
    const [gptReading, gptWindows] = gptFor(props.directory ?? routedDir(), now);
    if (gptReading) {
      children.push(ui.divider());
      children.push(panelSection(f.t("gpt.title"), providerBody("gpt", gptReading, gptWindows, now, display.Get().chip ?? "used")));
    }
    if (props.sessionId) {
      // 本会话统计：放在限额下面，不再重复设置页里已有的全局用量
      const sessionId = props.sessionId;
      const [sessionStats, turn, rev] = statsFor(sessionId);
      const _ = statsStore.changed.Version();
      children.push(ui.divider());
      children.push(
        panelSection(
          f.t("section.session"),
          sessionStats
            ? view.Memo("gu-session:" + sessionId, rev + ":" + report.look(), () => sessionUsageContent(sessionStats, turn))
            : ui.shimmer(f.t("stats.title"), ROW_LABEL),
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
