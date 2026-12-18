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
const consoleLib = require("./console");
const Report = require("./report");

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

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

module.exports = plugin.defineWindow((ctx) => {
  const f = util.new(ctx);
  const sessions = ctx.GetService("Sessions");
  const system = ctx.GetService("System");
  const popover = ctx.GetService("Popover");
  const layout = ctx.GetService("Layout");
  const commands = ctx.GetService("Commands");
  const store = ctx.GetService("Store");

  // What the header chip and the bottom strip show; the defaults are what Desktop's version showed.
  const display = store.Value("displayPreferences", { chip: "remaining", sidebar: "remaining", number: "monthly" });
  // A store of its own: `sidebarPreferences` held the bottom strip's switch, a surface this panel no
  // longer has, and an explicit false there would hide the new block.
  const bottomPrefs = store.Value("sidebarQuota", { showQuota: true });

  const limits = Limits.new(ctx);
  const statsStore = SS.newStore(ctx);
  // Contract numbers are not capabilities: official Rune 1.15 reports 1.15 but lacks the fork's
  // Layout.OpenSession. Use it as the fork signal for fork-only services and slots.
  let forkHost = false;
  try {
    forkHost = typeof layout.OpenSession === "function";
  } catch (err) {
    forkHost = false;
  }
  const version = /^(\d+)\.(\d+)/.exec(String(ctx.contract));
  const has114 = version !== null && Number(version[1]) === 1 && Number(version[2]) >= 14;
  // A plugin popover is bare unless `PopoverSpec.surface` asks for the host's card, and official Rune
  // has no such field: its popovers draw no frame at all. There the plugin draws the app's card
  // itself; the fork asks the host, so the glass and the elevation stay the app's.
  function popoverCard(content) {
    if (forkHost) {
      return content;
    }
    return ui.box({ radius: 12, border: "border-weak", fill: "surface-1", shadow: "floating" }, [content]);
  }
  // The sidebar quota block exists only where the host has sidebar.footer (fork) or the 1.13
  // bottom strip. Official 1.15 has neither, so its settings are not shown at all.
  const hasQuotaStrip = forkHost || !has114;
  const report = Report.new(ctx, { fmt: f, limits: limits, display: display, bottom: bottomPrefs, showBottom: hasQuotaStrip });

  // A calm clock for the reset countdowns: one redraw every 30 seconds, stopped as the plugin goes away.
  const clock = ctx.CreateSignal();
  let disposed = false;
  ctx.Disposing.Connect(() => {
    disposed = true;
  });
  task.spawn(async () => {
    while (!disposed) {
      await task.wait(30);
      if (!disposed) {
        clock.Fire();
      }
    }
  });

  function openReport() {
    layout.OpenSettings("report");
  }

  function routedDir() {
    const routed = sessions.Routed();
    return routed ? routed.directory ?? undefined : undefined;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Session statistics chip

  // Returns [stats, turnTps].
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
    const sessionId = props.sessionId;
    if (!sessionId) {
      return undefined;
    }
    const [stats, turnTps] = statsFor(sessionId);
    const _ = statsStore.changed.Version();
    if (!stats || stats.steps === 0) {
      return undefined;
    }
    const speed = turnTps ?? SS.sessionTps(stats);
    const counts = countsText(stats);
    const key = "gu-stats-" + sessionId;
    const label = speed !== undefined ? counts + " · " + f.tps(speed) : counts;
    // The slot's root element takes the slot's own id, so the anchor (keyed) element sits inside a wrapper.
    return ui.row({ align: "center" }, [
      ui.button({
        key: key,
        icon: "window-analytics",
        text: props.compact ? undefined : speed !== undefined ? f.tps(speed) : counts,
        variant: "ghost-muted",
        size: "small",
        label: label,
        help: label,
        onPress: () => {
          popover.Toggle({ id: "stats", anchorKey: key, triggerKey: key, side: "bottom", align: "end", data: { sessionId: sessionId } });
        },
      }),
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

  // The statistics on their own, without a card: the popover frames them and the side panel sets them
  // under its own "This session" heading.
  function statsContent(stats, turnTps, withTitle) {
    const rows = [];
    if (stats.llmMs > 0) {
      rows.push(detailRow(f.t("stats.llm"), SS.formatDuration(stats.llmMs)));
    }
    if (stats.toolMs > 0) {
      rows.push(detailRow(f.t("stats.tool"), SS.formatDuration(stats.toolMs)));
    }
    if (stats.ttftSteps > 0) {
      rows.push(detailRow(f.t("stats.ttft"), SS.formatDuration(stats.ttftMs / stats.ttftSteps)));
    }
    if (turnTps !== undefined) {
      rows.push(detailRow(f.t("stats.tpsTurn"), f.tps(turnTps)));
    }
    const sessionTps = SS.sessionTps(stats);
    if (sessionTps !== undefined) {
      rows.push(detailRow(f.t("stats.tps"), f.tps(sessionTps)));
    }
    const children = [];
    if (withTitle) {
      children.push(
        ui.row({ gap: 6, align: "center", shrink: true, minW: 0 }, [
          ui.icon("window-analytics", { color: "icon-weak" }),
          ui.text(f.t("stats.title"), { size: 13, weight: "semibold", color: "text-strong", truncate: true }),
        ]),
      );
    }
    // The counts keep their own line: beside the title they pushed it out of the popover and off the panel.
    children.push(ui.text(countsText(stats), { size: 11, color: "text-weak", tabular: true }));
    if (withTitle) {
      children.push(ui.divider());
    }
    children.push(ui.col({ gap: 6 }, rows));
    return ui.col({ gap: withTitle ? 8 : 10 }, children);
  }

  function renderStatsPopover(_view, props) {
    const sessionId = isTable(props.data) ? props.data.sessionId : undefined;
    if (typeof sessionId !== "string") {
      return undefined;
    }
    const [stats, turnTps] = statsFor(sessionId);
    const _ = statsStore.changed.Version();
    if (!stats) {
      return popoverCard(ui.col({ pad: 12 }, [ui.shimmer(f.t("stats.title"), ROW_LABEL)]));
    }
    return popoverCard(ui.col({ pad: 12 }, [statsContent(stats, turnTps, true)]));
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
      if (ringCount >= 48) {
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

  function renderQuotaChip(view, props) {
    const entry = limits.want(props.directory ?? routedDir(), Limits.SLOW);
    const _ = limits.changed.Version() + clock.Version() + display.Version();
    const now = system.Now();
    const windows = model.viewWindows(entry.info, now);
    const [short, month] = model.chipReadings(windows);
    if (!short) {
      return undefined;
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
    if (!props.compact) {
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
          ui.progressBar({
            key: "gu-chip-bar-" + w.key,
            w: "full",
            value: shown,
            max: 100,
            tone: w.level >= 2 ? "danger" : w.level === 1 ? "warning" : "accent",
            height: 4,
          }),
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

  // Contract 1.14 (our Rune build) adds the `sidebar.footer` slot and the `icon` titlebar variant.

  // Desktop's sidebar quota (sidebar.tsx): a heading with what the numbers mean, then one line per window, the
  // tightest window's reset beside its number. Above the sidebar's footer, where Desktop mounted it.
  function renderSidebarQuota(view, _props) {
    const _ = limits.changed.Version() + clock.Version() + display.Version() + bottomPrefs.Version();
    // Shown unless the user turned it off: an older store that never held the key keeps its default.
    if (bottomPrefs.Get().showQuota === false) {
      return undefined;
    }
    const entry = limits.want(routedDir(), Limits.SLOW);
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
  // Desktop's sidebar quota lives above the sidebar's footer (`sidebar.tsx` mounts it before
  // `vertical-tabs-footer`). `sidebar.footer` is fork-only; the official 1.15 has neither that
  // slot nor a sidebar quota, so it registers nothing and hides the related settings. Only the
  // 1.13 fallback still uses the bottom strip.
  if (forkHost) {
    let addedFooter = true;
    try {
      ctx.AddSlot({ id: "sidebar", at: "sidebar.footer", render: renderSidebarQuota });
    } catch (err) {
      addedFooter = false;
    }
    if (!addedFooter) {
      ctx.AddSlot({ id: "sidebar", at: "window.bottom", render: renderSidebarQuota });
    }
  } else if (!has114) {
    ctx.AddSlot({ id: "sidebar", at: "window.bottom", render: renderSidebarQuota });
  }
  const statsSpec = { id: "stats", title: f.t("stats.title"), width: 300, render: renderStatsPopover };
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
    run: () => {
      const dir = routedDir() ?? "";
      task.spawn(async () => {
        await limits.refresh(dir);
      });
    },
  });
  if (forkHost) {
    // Fork only: Rune draws this as a round icon at the foot of the left sidebar. The
    // official app keeps the report in Settings and the command palette instead.
    ctx.AddTitlebarItem({
      id: "usage",
      show: () => {
        const item = { label: f.t("report.nav"), title: f.t("command.report"), icon: "usage" };
        if (has114) {
          item.variant = "icon";
        }
        return item;
      },
      run: openReport,
    });
  }

  // -------------------------------------------------------------------------------------------------------------
  // Your usage: the local stats for today, 7 or 30 days, as Desktop's UsagePanel shows them (panel.tsx Details).

  const server = ctx.GetService("Server");
  // Its own Console client for the graph's cross-device days; the report has another for its export.
  const con = consoleLib.new(ctx);
  const usageChanged = ctx.CreateSignal();
  const USAGE_TTL = 60_000;
  const usage = {
    range: "week",
    data: undefined,
    at: 0,
    loading: false,
    failed: false,
    gen: 0,
  };

  // Returns [from, to].
  function usageBounds(range) {
    const now = system.Now();
    if (range === "today") {
      // The local day so far, as Desktop's rangeBounds (midnight in the user's zone).
      const offset = system.UtcOffset(now) * 1000;
      return [now - ((((now + offset) % 86_400_000) + 86_400_000) % 86_400_000), now];
    }
    return [now - (range === "month" ? 30 : 7) * 86_400_000, now];
  }

  function usageReload() {
    const [from, to] = usageBounds(usage.range);
    usage.gen += 1;
    const gen = usage.gen;
    usage.loading = true;
    task.spawn(async () => {
      const res = await server.RequestAsync("GET", `/api/experimental/session/stats?from=${Math.floor(from)}&to=${Math.floor(to)}&tools=detail`);
      if (disposed || gen !== usage.gen) {
        return;
      }
      usage.loading = false;
      usage.at = system.Now();
      if (res.ok && isTable(res.json) && isTable(res.json.data)) {
        usage.data = res.json.data;
        usage.failed = false;
      } else {
        usage.failed = true;
      }
      usageChanged.Fire();
    });
  }

  function usageWant() {
    if ((usage.data === undefined || system.Now() - usage.at > USAGE_TTL) && !usage.loading) {
      usageReload();
    }
  }

  function usagePick(range) {
    if (usage.range === range) {
      return;
    }
    usage.range = range;
    usage.data = undefined;
    usage.at = 0;
    usage.failed = false;
    usageChanged.Fire();
  }

  // The year behind the panel's contribution graph (panel.tsx): 52 full weeks back, Sunday first, in UTC.
  const i18n = ctx.GetService("I18n");
  const year = { data: undefined, activity: undefined, at: 0, loading: false, gen: 0 };
  const YEAR_TTL = 300_000;

  function utcToday() {
    const t = new Date(Math.floor(system.Now() / 1000) * 1000);
    return model.daysFromCivil(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
  }

  // Returns [from, to].
  function heatBounds() {
    const now = system.Now();
    const today = utcToday();
    // 1970-01-01 was a Thursday: this lands on the Sunday of this week, then 51 weeks back.
    const sunday = today - ((((today + 4) % 7) + 7) % 7);
    return [(sunday - 51 * 7) * 86_400_000, now];
  }

  function dayKey(index) {
    return utcDate(index * 86_400_000);
  }

  function dayMs(date) {
    const m = /^(\d+)-(\d+)-(\d+)$/.exec(date);
    if (!m) {
      return 0;
    }
    return model.daysFromCivil(Number(m[1]), Number(m[2]), Number(m[3])) * 86_400_000;
  }

  function monthLabel(date) {
    // "Nov 3" or "3 nov": the alphabetic run is the month's name in the interface language.
    const words = i18n.Date(dayMs(date) + 43_200_000, "monthDay");
    const m = /[A-Za-z]+/.exec(String(words));
    return m ? m[0] : MONTH_ABBR[new Date(Math.floor(dayMs(date) / 1000) * 1000).getUTCMonth()];
  }

  function yearReload() {
    const [from, to] = heatBounds();
    year.gen += 1;
    const gen = year.gen;
    year.loading = true;
    task.spawn(async () => {
      const res = await server.RequestAsync(
        "GET",
        `/api/experimental/session/stats?from=${Math.floor(from)}&to=${Math.floor(to)}&tools=none&timezone=UTC`,
      );
      if (disposed || gen !== year.gen) {
        return;
      }
      year.loading = false;
      year.at = system.Now();
      if (res.ok && isTable(res.json) && isTable(res.json.data)) {
        year.data = res.json.data;
      }
      const activity = year.data && isTable(year.data.activity) ? vals(year.data.activity) : [];
      // Console covers every device; merge its 90-day export by the larger count per UTC day, as
      // panel.tsx's mergeActivityDays does.
      if (con.connected()) {
        const exported = await con.export("90d");
        if (exported.ok && typeof exported.csv === "string") {
          const merged = {};
          for (const day of activity) {
            if (typeof day.date === "string") {
              merged[day.date] = day.steps ?? 0;
            }
          }
          const remote = {};
          for (const row of consoleLib.parse(exported.csv)) {
            if (row.day !== "") {
              remote[row.day] = (remote[row.day] ?? 0) + row.requests;
            }
          }
          for (const [day, steps] of Object.entries(remote)) {
            merged[day] = Math.max(merged[day] ?? 0, steps);
          }
          const list = [];
          for (const [day, steps] of Object.entries(merged)) {
            list.push({ date: day, steps: steps });
          }
          year.activity = list;
        }
      }
      usageChanged.Fire();
    });
  }

  function yearWant() {
    if ((year.data === undefined || system.Now() - year.at > YEAR_TTL) && !year.loading) {
      yearReload();
    }
  }

  // Model names come from the server's model list, a cached read safe in a render (report.js's catalog).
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

  // The contribution graph: weeks of seven UTC days, the busiest day spread over four green levels.
  // HEAT[level] for level 0..4.
  const HEAT = [
    ["surface-3", 1.0],
    ["status-success", 0.28],
    ["status-success", 0.52],
    ["status-success", 0.76],
    ["status-success", 1.0],
  ];

  // The days to draw: the merged console list, or a stats document's activity.
  function heatWeeks(activity) {
    const counts = {};
    for (const day of activity) {
      if (typeof day.date === "string") {
        counts[day.date] = day.steps ?? 0;
      }
    }
    const [from] = heatBounds();
    const fromDay = Math.floor(from / 86_400_000);
    // Runs to the Saturday that closes this week, so the last column is as tall as the rest: days
    // still to come draw as empty squares rather than a ragged edge.
    let endDay = utcToday();
    endDay += 6 - ((((endDay + 4) % 7) + 7) % 7);
    const days = [];
    let peak = 1;
    for (let index = fromDay; index <= endDay; index++) {
      const steps = counts[dayKey(index)] ?? 0;
      peak = Math.max(peak, steps);
      days.push({ date: dayKey(index), steps: steps });
    }
    const weeks = [];
    let at = 0;
    while (at < days.length) {
      const cells = [];
      for (let k = 1; k <= 7; k++) {
        const day = days[at];
        if (day) {
          const level = day.steps === 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((day.steps / peak) * 4)));
          cells.push({ date: day.date, steps: day.steps, level: level });
          at += 1;
        } else {
          cells.push({ outside: true });
        }
      }
      weeks.push({ days: cells });
    }
    // A month's name on the first column that starts it, three columns clear of the last one.
    // `index` is the 1-based column number, as in the Luau.
    let lastMonth = "";
    let lastLabel = -3;
    for (const [i0, week] of weeks.entries()) {
      const index = i0 + 1;
      let firstDay = undefined;
      for (const cell of week.days) {
        if (!cell.outside && cell.date) {
          firstDay = cell;
          break;
        }
      }
      if (firstDay) {
        const name = monthLabel(firstDay.date);
        const dayOfMonth = Number(firstDay.date.slice(8, 10)) || 0;
        if (index === 1 || (dayOfMonth <= 7 && name !== lastMonth && index - lastLabel >= 3)) {
          week.month = name;
          lastMonth = name;
          lastLabel = index;
        }
      }
    }
    return weeks;
  }

  function usageHeatmap(view, width) {
    yearWant();
    const activity = year.activity ?? (year.data && isTable(year.data.activity) ? vals(year.data.activity) : []);
    const weeks = heatWeeks(activity);
    if (weeks.length === 0) {
      return undefined;
    }
    let total = 0;
    let first = undefined;
    for (const week of weeks) {
      for (const cell of week.days) {
        total += cell.steps ?? 0;
        if (first === undefined && !cell.outside && (cell.steps ?? 0) > 0) {
          first = cell.date;
        }
      }
    }
    const cols = weeks.length;
    const panel = Math.max(width ?? 420, 300);
    const gap = panel >= 460 ? 2 : 1;
    const cellW = (panel - 32 - 22 - (cols - 1) * gap) / cols;
    const cellH = Math.max(4, Math.min(9, Math.floor(cellW + 0.5)));
    // Month names pinned over the column each one starts.
    const months = [];
    for (const [i0, week] of weeks.entries()) {
      const index = i0 + 1;
      if (week.month) {
        months.push(
          ui.text(week.month, {
            key: "m" + index,
            size: 9,
            color: "text-weaker",
            noWrap: true,
            pin: { left: 22 + (index - 1) * (cellW + gap), top: 0 },
          }),
        );
      }
    }
    const columns = [];
    for (const [i0, week] of weeks.entries()) {
      const index = i0 + 1;
      const cells = [];
      for (const [d0, cell] of week.days.entries()) {
        const dayIndex = d0 + 1;
        const entry = HEAT[cell.level ?? 0];
        const fill = entry[0];
        const alpha = entry[1];
        cells.push(
          ui.box({
            key: String(index * 10 + dayIndex),
            w: "full",
            h: cellH,
            radius: 2,
            fill: fill,
            opacity: cell.outside ? 0 : alpha,
            help:
              cell.outside || !cell.date
                ? undefined
                : f.t("activity.steps", { date: i18n.Date(dayMs(cell.date) + 43_200_000, "monthDay"), count: cell.steps ?? 0 }),
          }),
        );
      }
      columns.push(ui.col({ key: "w" + index, gap: gap, grow: 1, minW: 0 }, cells));
    }
    const dayNames = { 2: "activity.mon", 4: "activity.wed", 6: "activity.fri" };
    const dayLabels = [];
    for (let index = 1; index <= 7; index++) {
      const kids = [];
      if (dayNames[index]) {
        kids.push(ui.text(f.t(dayNames[index]), { size: 9, color: "text-weaker", noWrap: true }));
      }
      dayLabels.push(ui.box({ key: "d" + index, h: cellH, justify: "center" }, kids));
    }
    const legend = [ui.text(f.t("activity.less"), { size: 10, color: "text-weak" })];
    for (let level = 0; level <= 4; level++) {
      const entry = HEAT[level];
      legend.push(ui.box({ key: "l" + level, w: 9, h: 9, radius: 2, fill: entry[0], opacity: entry[1] }));
    }
    legend.push(ui.text(f.t("activity.more"), { size: 10, color: "text-weak" }));
    const connected = con.connected();
    let sourceText = f.t(connected ? "activity.sourceBoth" : "activity.sourceLocal");
    if (first !== undefined) {
      sourceText += " · " + f.t("activity.from", { date: i18n.Date(dayMs(first) + 43_200_000, "monthDayYear") });
    }
    let sourceNode;
    if (connected) {
      sourceNode = ui.text(sourceText, { size: 10, color: "text-weaker", grow: 1, shrink: true });
    } else {
      sourceNode = ui.box(
        {
          key: "gu-heat-connect",
          role: "button",
          label: f.t("activity.connectConsole"),
          radius: 4,
          px: 3,
          py: 1,
          hover: "surface-hover",
          onPress: () => {
            layout.OpenSettings("report");
          },
        },
        [ui.text(f.t("activity.connectConsole"), { size: 10, color: "text-weak" })],
      );
    }
    return ui.col({ w: "full", gap: 6 }, [
      ui.row({ w: "full", gap: 8, align: "center" }, [
        ui.text(f.t("section.activity"), { size: 11, weight: "semibold", color: "text-weak" }),
        ui.text(f.t("activity.total", { count: total }), { size: 10, color: "text-weaker" }),
      ]),
      ui.box({ w: "full", h: 12 }, months),
      // The day names ride in the grid's 22 pt start padding, so the squares take the full width.
      ui.box({ w: "full" }, [
        ui.col({ w: 18, gap: gap, pin: { left: 0, top: 0 } }, dayLabels),
        ui.row({ w: "full", gap: gap, pl: 22 }, columns),
      ]),
      ui.row({ w: "full", gap: 8, align: "center", wrap: true, pt: 2 }, [
        sourceNode,
        ui.box({ grow: 1 }),
        ui.row({ gap: 3, align: "center" }, legend),
      ]),
    ]);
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
      let group = groups[id];
      if (!group) {
        group = { id: id, providerID: entry.model.providerID, steps: 0, fresh: 0, cache: 0, tokens: 0, name: undefined };
        groups[id] = group;
        order.push(id);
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
    for (const id of order) {
      const group = groups[id];
      const name = group.name ?? usageModelName(group.providerID, id);
      rows.push(
        ui.col(
          {
            key: id,
            gap: 3,
            help: f.t("model.breakdown", { fresh: f.compact(group.fresh), cache: f.compact(group.cache) }),
          },
          [
            ui.row({ w: "full", gap: 8, align: "center" }, [
              ui.text(name, { size: 12, color: "text-base", grow: 1, shrink: true, truncate: true }),
              ui.text(f.compact(group.tokens), { size: 11, color: "text-strong", tabular: true }),
            ]),
            ui.progressBar({
              key: "gu-model-bar-" + id,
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

  function usageTools(data) {
    const tools = data.tools;
    if (!isTable(tools) || tools.mode === "none") {
      return undefined;
    }
    const totals = tools.totals ?? {};
    const calls = totals.calls ?? 0;
    if (calls === 0) {
      return undefined;
    }
    const rate = calls > 0 ? ((totals.succeeded ?? 0) / calls) * 100 : 100;
    const rows = [];
    if (tools.mode === "detail" && isTable(tools.usage)) {
      const list = [...vals(tools.usage)];
      list.sort((a, b) => {
        const ca = a.calls ?? 0;
        const cb = b.calls ?? 0;
        return ca > cb ? -1 : cb > ca ? 1 : 0;
      });
      for (const [i0, entry] of list.entries()) {
        if (i0 + 1 > 4) {
          break;
        }
        rows.push(
          ui.row({ key: entry.name, gap: 8, align: "center" }, [
            ui.text(entry.name, { size: 12, color: "text-base", mono: true, grow: 1, shrink: true, truncate: true }),
            ui.text(f.whole(entry.calls ?? 0), { size: 11, color: "text-weak", tabular: true }),
            ui.text((entry.failed ?? 0) > 0 ? f.t("tools.failed", { count: entry.failed }) : "", {
              size: 10,
              color: "status-danger",
            }),
          ]),
        );
      }
    }
    const children = [
      ui.text(f.t("section.tools"), { size: 11, weight: "semibold", color: "text-weak" }),
      ui.text(f.t("tools.calls", { calls: f.whole(calls), rate: f.decimal(rate, 1) }), { size: 11, color: "text-weaker" }),
    ];
    for (const row of rows) {
      children.push(row);
    }
    return ui.col({ w: "full", gap: 6 }, children);
  }

  function renderUsage(view, width) {
    const _ = usageChanged.Version() + clock.Version();
    usageWant();
    const ranges = ["today", "week", "month"];
    const tabs = [];
    for (const range of ranges) {
      tabs.push(
        ui.button({
          key: "gu-usage-" + range,
          text: f.t("range." + range),
          variant: usage.range === range ? "neutral" : "ghost",
          size: "small",
          pressed: usage.range === range,
          onPress: () => {
            usagePick(range);
          },
        }),
      );
    }
    const head = ui.row({ w: "full", gap: 8, align: "center" }, [
      ui.text(f.t("section.usage"), { size: 12, weight: "semibold", color: "text-weak", grow: 1 }),
      ui.row({ gap: 2 }, tabs),
    ]);
    const data = usage.data;
    if (data === undefined) {
      return ui.col({ gap: 8 }, [
        head,
        ui.text(usage.failed ? f.t("stats.error") : f.t("usage.loading"), { size: 12, color: "text-weak" }),
      ]);
    }
    // The year graph stands on its own: an empty range still shows it, as panel.tsx does.
    const heat = usageHeatmap(view, width);
    if ((data.steps ?? 0) === 0 && (data.prompts ?? 0) === 0 && heat === undefined) {
      return ui.col({ gap: 8 }, [head, ui.text(f.t("stats.empty"), { size: 12, color: "text-weak" })]);
    }
    const t = data.tokens ?? {};
    const fresh = (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0);
    const subagents = data.subagents ?? 0;
    const tiles = ui.col({ gap: 10 }, [
      ui.row({ gap: 10 }, [
        usageTile(f.t("stat.prompts"), f.whole(data.prompts ?? 0)),
        usageTile(f.t("stat.steps"), f.whole(data.steps ?? 0)),
      ]),
      ui.row({ gap: 10 }, [
        usageTile(f.t("stat.tokens"), f.compact(fresh)),
        usageTile(
          f.t("stat.sessions"),
          f.whole(data.sessions ?? 0),
          subagents > 0 ? f.t("stat.subagents", { count: subagents }) : undefined,
        ),
      ]),
    ]);
    const children = [head, tiles];
    if (usage.range !== "today") {
      let note = f.t("stat.days", { count: data.activeDays ?? 0 });
      if ((data.streak ?? 0) > 1) {
        note += " · " + f.t("stat.streak", { count: data.streak });
      }
      children.push(ui.text(note, { size: 11, color: "text-weaker" }));
    }
    if (heat) {
      children.push(heat);
    }
    children.push(usageTokens(data));
    const models = usageModels(data);
    if (models) {
      children.push(models);
    }
    const tools = usageTools(data);
    if (tools) {
      children.push(tools);
    }
    return ui.col({ w: "full", gap: 14 }, children);
  }

  // -------------------------------------------------------------------------------------------------------------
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
    children.push(ui.divider());
    children.push(renderUsage(view, props.width));
    if (props.sessionId) {
      // The statistics go in bare: the section's own heading is the card here, and a frame around them
      // only squeezed the rows until the values fell off the panel.
      const [sessionStats, turnTps] = statsFor(props.sessionId);
      const _ = statsStore.changed.Version();
      children.push(ui.divider());
      children.push(
        panelSection(
          f.t("section.session"),
          sessionStats ? statsContent(sessionStats, turnTps, false) : ui.shimmer(f.t("stats.title"), ROW_LABEL),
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
