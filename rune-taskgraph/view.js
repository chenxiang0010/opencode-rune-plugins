// The Tasks panel: header, Tree view and Graph view (cards over an SVG of Bézier connectors), the node detail popover
// and the prompt dialog. Every function here is a render: it never awaits; presses run in plain (handler) functions.

const ui = require("@opencode/ui");
const Graph = require("./graph");
const Model = require("./model");
const Text = require("./text");
const Timeline = require("./timeline");

const ZOOM_MIN = 0.4;
const ZOOM_MAX = 2;
const HEADER_H = 82;

const CARD_W = Graph.CARD_W;

// Timeline: from this panel width up, names get a column of their own; below it they sit above their bar.
const TIME_WIDE = 620;
const TIME_NAMES = 210;
const TIME_STATS = 104;
const TIME_COLOR = {
  running: "accent",
  done: "status-success",
  error: "status-danger",
  attention: "status-warning",
  stopped: "status-warning",
  idle: "icon-weaker",
};

// The official host has `ui.surface` (1.14): its pointer and wheel events drive a camera of the plugin's own, so the
// graph pans by dragging the background or with the wheel, and zooms with Alt + wheel (the host keeps Ctrl + wheel).
let hasSurface = false;
try {
  hasSurface = typeof ui.surface === "function";
} catch (e) {
  hasSurface = false;
}
const GRID = 16;
// Alt + wheel: zoom factor per point of wheel delta.
const WHEEL_ZOOM = 0.0015;

const View = {};

/**
 * Deps: { ctx, families (the store of family.js), t(key, args?), prefs (StoreValue of { mode, fold, autofit, autoOpen, narrowNoAutoOpen,
 *   composerStrip, titlebarBadge }),
 *   uiChanged (ScriptSignal: panel-local state changed), openNode(id, anchorKey), openDetail(id, anchorKey, side?),
 *   openTranscript(id, role),
 *   openPrompt(id), openTasks(), panelId }
 */

const STATE_COLOR = {
  done: "status-success",
  error: "status-danger",
  attention: "status-warning",
  stopped: "status-warning",
  idle: "icon-weaker",
};
// The tint behind a state's word.
const STATE_TINT = Object.freeze({
  running: "status-info-bg",
  done: "status-success-bg",
  stopped: "status-warning-bg",
  attention: "status-warning-bg",
  error: "status-danger-bg",
});
// A model's own dot, so the same model reads the same on every card. Literal mid-tones, because they have to read on
// both schemes (the avatar tokens go dark in dark), and none of the hues that name a state: green, amber and red.
const MODEL_HUES = ["#5B8DEF", "#9B7BF7", "#E667AF", "#22AFC6", "#C065E8", "#4FA3F7"];
function modelHue(name) {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return MODEL_HUES[hash % MODEL_HUES.length];
}

// Screen-space margin kept around the viewport when culling graph cards.
const CULL_MARGIN = 96;
// Sessions of one family whose panel keeps its layout and images.
const PANELS_PER_FAMILY = 6;

const HEADER_ROW = Object.freeze({ w: "full", h: 36, px: 10, gap: 6, align: "center" });
const META = Object.freeze({ size: 12, color: "text-weak", truncate: true });
const TREE_ROW = Object.freeze({ w: "full", h: 28, pr: 6, gap: 6, align: "center", radius: 4, hover: "surface-hover", press: "surface-press", hoverGroup: true });

function isTable(value) {
  return typeof value === "object" && value !== null;
}

function clearObject(map) {
  for (const key of Object.keys(map)) {
    delete map[key];
  }
}

// Luau leaves a `nil` field out of a props table; strict props want it absent too.
function defined(props) {
  for (const key of Object.keys(props)) {
    if (props[key] === undefined) {
      delete props[key];
    }
  }
  return props;
}

View.new = function (deps) {
  const api = {};
  const ctx = deps.ctx;
  const families = deps.families;
  const T = deps.t;
  const images = ctx.GetService("Images");
  const theme = ctx.GetService("Theme");
  const i18n = ctx.GetService("I18n");
  const system = ctx.GetService("System");
  const toast = ctx.GetService("Toast");
  let models;
  // The catalog's names, asked once per model until the catalog changes.
  let modelNames = {};
  let modelsSeq = 0;
  try {
    models = ctx.GetService("Models");
    // The catalog can land after the first draw: redraw so ids become names.
    models.Changed.Connect(() => {
      modelNames = {};
      modelsSeq += 1;
      deps.uiChanged.Fire();
    });
  } catch (e) {
    models = models ?? undefined;
  }
  let themeSeq = 0;
  theme.Changed.Connect(() => {
    themeSeq += 1;
  });
  let ink = "";
  // What cards paint with, read once per render instead of once per card.
  let cardBase = "bg-base";
  let accentSeq = -1;
  let accentTint = "#4C6FFF";
  /** What every memo here draws with besides its own data: the theme, the language and the model names. */
  function look() {
    // The theme alone, for the rasters.
    const dark = theme.IsDark();
    cardBase = dark ? "surface-1" : "bg-base";
    ink = `${dark ? "d" : "l"}:${theme.Current().id}:${themeSeq}`;
    return `${ink}:${i18n.Locale().id}:${modelsSeq}`;
  }

  // Panel-local state (not persisted), by session id: user folds, opened fold groups, closed tree branches.
  const state = { folded: {}, expanded: {}, closed: {} };

  /**
   * What each panel draws the graph with. Two panels can show two families, or two sessions of one:
   * camera (one per root, so it holds while the reader goes through a family's sessions):
   *   k, touched; bx, by: where the graph's origin sits in the viewport once the reader moved it (undefined: centred);
   *   drag; missed: the graph changed under a drag, and what it asks of the camera waits for the release;
   *   last: the panel drawn last, which a new one starts from
   * panel (one per session): cam; shown: the camera as last drawn, so handlers and the zoom buttons start from what is
   *   on screen; seen: card ids on screen last draw, so a card that appears off-screen can be panned into view;
   *   refit: this draw pulled the zoom back to the fit; its layout and its two images
   */
  const cameras = {};
  // Panels live outside their camera so its state stays acyclic, as the host object model requires.
  const panels = {};
  let panelSeq = 0;
  function release(id) {
    const panel = panels[id];
    if (!panel) {
      return;
    }
    for (const image of [panel.dotsImage, panel.edgeImage]) {
      if (image) {
        images.Release(image);
      }
    }
    delete panels[id];
  }
  function panelOf(rootId, sessionId) {
    let cam = cameras[rootId];
    if (!cam) {
      cam = { k: undefined, touched: false, bx: undefined, by: undefined, drag: undefined, missed: false, last: undefined, panels: {} };
      cameras[rootId] = cam;
    }
    const panelId = cam.panels[sessionId];
    let s = panelId !== undefined ? panels[panelId] : undefined;
    if (!s) {
      const last = cam.last !== undefined ? panels[cam.last] : undefined;
      panelSeq += 1;
      s = {
        id: panelSeq,
        cam: cam,
        shown: last ? last.shown : { k: 1, bx: 0, by: 0, w: 0, h: 0 },
        seen: last ? last.seen : {},
        seenInit: last ? last.seenInit : false,
        lastFitKey: last ? last.lastFitKey : undefined,
        refit: false,
        derivedKey: "",
        derivedSeq: 0,
      };
      panels[s.id] = s;
      const old = Object.keys(cam.panels);
      if (old.length >= PANELS_PER_FAMILY) {
        release(cam.panels[old[0]]);
        delete cam.panels[old[0]];
      }
    } else {
      // Last in the list: the first one is the longest unused.
      delete cam.panels[sessionId];
    }
    cam.panels[sessionId] = s.id;
    cam.last = s.id;
    return s;
  }
  families.dropped.Connect((family) => {
    const rootId = family.root ? family.root.id : undefined;
    const cam = rootId !== undefined ? cameras[rootId] : undefined;
    const heir = families.find(rootId);
    if (cam && !(heir && heir.root && heir.root.id === rootId)) {
      Object.values(cam.panels).forEach(release);
      delete cameras[rootId];
    }
  });

  function bump() {
    deps.uiChanged.Fire();
  }

  // The camera has a signal of its own: a drag redraws the canvas, not the strip, the badge or the header.
  const camera = ctx.CreateSignal();

  // Separate 1 Hz clock for the duration text of running nodes. It runs only while the panel is drawn and a node runs.
  const clock = ctx.CreateSignal();
  let clockOn = false;
  let clockStopped = false;
  let drawn = false;
  ctx.Disposing.Connect(() => {
    clockStopped = true;
  });
  function runClock(family) {
    if (!Object.keys(family.running).some((id) => family.running[id])) {
      return;
    }
    drawn = true;
    if (clockOn || clockStopped) {
      return;
    }
    clockOn = true;
    task.defer(async () => {
      while (true) {
        await task.wait(1);
        // A tick no panel with a running node drew: the next one that does starts the clock again.
        if (clockStopped || !drawn) {
          break;
        }
        drawn = false;
        clock.Fire();
      }
      clockOn = false;
    });
  }

  function prefs() {
    const value = deps.prefs.Get();
    return isTable(value) ? value : {};
  }
  function setPref(key, value) {
    const next = Object.assign({}, prefs());
    next[key] = value;
    deps.prefs.Set(next);
  }

  function stateWord(cardState) {
    if (cardState === "attention") {
      return T("attention");
    }
    return T("state." + cardState);
  }
  function kindLabel(node) {
    return T("kind." + node.role);
  }

  /** The catalog's `{ modelName, providerName }` for a node's model; empty when it lists neither. */
  function modelInfo(node) {
    if (!node.model || !models) {
      return {};
    }
    const key = node.model.providerID + "/" + node.model.id;
    let info = modelNames[key];
    if (!info) {
      try {
        info = models.Get(node.model.providerID, node.model.id) ?? {};
      } catch (e) {
        info = {};
      }
      modelNames[key] = info;
    }
    return info;
  }
  /** "DeepSeek V4.1 Flash · high", or "" while the server names no model. */
  function modelText(node) {
    return Model.modelLabel(node.model, modelInfo(node).modelName);
  }

  /** Total tokens of a node: input + output only, without cache (0 when the server reported none yet). */
  function tokenTotal(node) {
    const tokens = node.tokens;
    if (!tokens) {
      return 0;
    }
    return (tokens.input ?? 0) + (tokens.output ?? 0);
  }

  /** Cache tokens of a node, shown apart from the total. */
  function tokenCache(node) {
    const tokens = node.tokens;
    if (!tokens) {
      return 0;
    }
    const cache = tokens.cache ?? {};
    return (cache.read ?? 0) + (cache.write ?? 0);
  }

  /** Compact node stats for cards and tree rows: "84K Tokens · 4m 12s" (each part only when known). */
  function nodeStats(node) {
    const parts = [];
    const total = tokenTotal(node);
    if (total > 0) {
      parts.push(`${Text.tokens(total)} ${T("detail.tokens")}`);
    }
    if (node.startedAt > 0) {
      const elapsed = (node.endedAt ?? system.Now()) - node.startedAt;
      if (elapsed > 0) {
        parts.push(Text.duration(elapsed));
      }
    }
    return parts.join(" · ");
  }

  /** The state mark: the host spinner while running, a coloured dot otherwise. */
  function stateMark(cardState, size) {
    if (cardState === "running") {
      return ui.loader({ size: Math.max(8, size + 3) });
    }
    return ui.box({ w: size, h: size, radius: size / 2, fill: STATE_COLOR[cardState] ?? "icon-weaker" });
  }

  /** A card's solid fill, as the session composer's: a raised layer in dark, the page's white in light. */
  function cardFill() {
    return cardBase;
  }

  /** The theme's accent as `#RRGGBB`, to tint with: `accent-subtle` is nearly grey in some dark themes. */
  function accentHex() {
    if (accentSeq !== themeSeq) {
      const hex = theme.Resolve("accent");
      accentTint = typeof hex === "string" && /^#[0-9a-f]{6}/i.test(hex) ? hex.slice(0, 7) : "#4C6FFF";
      accentSeq = themeSeq;
    }
    return accentTint;
  }

  /** A state's mark and word on its own tint. */
  function statePill(cardState, children, k) {
    return ui.row({ h: 17 * k, px: 6 * k, gap: 4 * k, align: "center", radius: 8.5 * k, fill: STATE_TINT[cardState] ?? "surface-3" }, children);
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Derived layout, cached by data version, folds and width.

  let foldVer = 0;
  let derivedSeq = 0;
  function keepSet(family, sessionId) {
    const ids = {};
    let id = sessionId;
    while (id && !ids[id]) {
      ids[id] = true;
      const info = family.infos[id];
      id = info ? info.parentID : undefined;
    }
    return ids;
  }
  function derive(s, family, tree, sessionId, width) {
    const p = prefs();
    const key = `${foldVer}:${deps.prefs.Version()}:${Math.floor(width / 8)}:${sessionId}`;
    if (key === s.derivedKey && tree === s.derivedTree) {
      return s.layout;
    }
    s.derivedKey = key;
    s.derivedTree = tree;
    derivedSeq += 1;
    s.derivedSeq = derivedSeq;
    const cards = Graph.buildCards(
      tree,
      {
        auto: p.fold === true,
        folded: state.folded,
        expanded: state.expanded,
        keep: keepSet(family, sessionId),
      },
      (node) => node.preview
    );
    const layout = Graph.layoutCards(cards, width);
    layout.edgeSig = edgeSignature(layout);
    s.layout = layout;
    return layout;
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Edges: one SVG for every connector, re-rasterized only when the layout or the theme changes (the scroll fallback
  // also keys it by its quantized zoom).

  /** Returns `[#rrggbb, alpha]`. */
  function rgb(color) {
    const hex = theme.Resolve(color);
    const rgbPart = hex.slice(0, 7);
    let alpha = parseInt(hex.slice(7, 9), 16);
    if (Number.isNaN(alpha)) {
      alpha = 255;
    }
    return [rgbPart, (alpha / 255).toFixed(3)];
  }
  /** The dot grid over a `w` by `h` area, drawn behind the whole canvas (the host's world), as the original's grid. */
  function dotsBackdrop(s, w, h, key) {
    if (key === s.dotsKey && s.dotsImage) {
      return s.dotsImage;
    }
    const scale = Math.min(1, 1600 / Math.max(w, h, 1));
    const pw = Math.max(1, Math.ceil(w * scale));
    const ph = Math.max(1, Math.ceil(h * scale));
    const [dot, dotAlpha] = rgb("border-weak");
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="0 0 ${w} ${h}">`,
      `<defs><pattern id="g" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="8" cy="8" r="0.8" fill="${dot}" fill-opacity="${dotAlpha}"/></pattern></defs>`,
      `<rect width="100%" height="100%" fill="url(#g)"/></svg>`,
    ].join("");
    const image = images.FromSvg(svg);
    if (s.dotsImage) {
      images.Release(s.dotsImage);
    }
    s.dotsImage = image;
    s.dotsKey = key;
    return image;
  }

  /** Geometry-only signature of a layout's connectors: same drawing, same key, whatever poll produced it. */
  function edgeSignature(layout) {
    let hash = 5381;
    const text = layout.edges.map((edge) => edge.d).join("");
    for (let i = 0; i < text.length; i++) {
      hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
    }
    return layout.width + "x" + layout.height + ":" + layout.edges.length + ":" + hash;
  }

  function edgesImage(s, layout, k, key) {
    if (key === s.edgeKey && s.edgeImage) {
      return s.edgeImage;
    }
    const w = layout.width * k;
    const h = layout.height * k;
    const scale = Math.min(1.5, 1800 / Math.max(w, h, 1));
    const pw = Math.max(1, Math.ceil(w * scale));
    const ph = Math.max(1, Math.ceil(h * scale));
    const [line, lineAlpha] = rgb("border-strong");
    const solid = [];
    const dashed = [];
    for (const edge of layout.edges) {
      (edge.fold ? dashed : solid).push(`<path d="${edge.d}"/>`);
    }
    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${pw}" height="${ph}" viewBox="0 0 ${layout.width} ${layout.height}">`,
      `<g fill="none" stroke="${line}" stroke-opacity="${lineAlpha}" stroke-width="1.4" stroke-linecap="round">`,
      solid.join(""),
      `</g><g fill="none" stroke="${line}" stroke-opacity="${lineAlpha}" stroke-width="1.4" stroke-dasharray="4 3">`,
      dashed.join(""),
      "</g></svg>",
    ].join("");
    const image = images.FromSvg(svg);
    if (s.edgeImage) {
      images.Release(s.edgeImage);
    }
    s.edgeImage = image;
    s.edgeKey = key;
    return image;
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Graph cards.

  function agentCard(card, k, ox, oy, current) {
    const node = card.node;
    const cardState = Graph.stateOf(node.status);
    const isCurrent = node.id === current;
    const key = "card:" + node.id;
    const fs = (n) => Math.max(6, n * k);
    const model = modelText(node);
    const badges = [];
    // Under the main card everything is a subagent unless it says otherwise: the model gets that width instead.
    if (node.role !== "subagent" || model === "") {
      badges.push(ui.text("{1}", { size: fs(10), weight: "medium", color: "text-weak", noWrap: true }, kindLabel(node)));
    }
    if (model !== "") {
      badges.push(
        ui.row({ shrink: true, minW: 0, h: 16 * k, px: 6 * k, gap: 4 * k, align: "center", radius: 8 * k, fill: "surface-3", clip: true, help: model }, [
          ui.box({ w: 5 * k, h: 5 * k, radius: 2.5 * k, fill: modelHue(node.model ? node.model.id : model) }),
          ui.text("{1}", { size: fs(9.5), weight: "medium", color: "text-base", truncate: true }, model),
        ])
      );
    }
    const top = [
      ui.row({ w: "full", h: 16 * k, gap: 5 * k, align: "center", clip: true }, badges),
      ui.box({ w: "full", maxH: 36 * k, clip: true }, [
        ui.text("{1}", { size: fs(12), weight: "semibold", lineHeight: 18 * k, color: "text-strong", wrap: true, w: "full" }, node.title),
      ]),
    ];
    const stats = nodeStats(node);
    if (stats !== "") {
      top.push(
        ui.box({ w: "full", h: 13 * k, clip: true }, [
          ui.text("{1}", { size: fs(10), lineHeight: 13 * k, color: "text-weak", mono: true, truncate: true, w: "full" }, stats),
        ])
      );
    }
    if (card.lines > 0) {
      top.push(
        ui.box(
          {
            w: "full",
            h: card.lines * Graph.TEXT_LINE * k + 2 * k,
            clip: true,
            radius: 3 * k,
          },
          [ui.text("{1}", { size: fs(10), lineHeight: Graph.TEXT_LINE * k, color: "text-base", wrap: true, w: "full" }, node.preview)]
        )
      );
    }
    const word = ui.text("{1}", { size: fs(10), weight: "medium", color: "text-strong", noWrap: true }, stateWord(cardState));
    const bar = [statePill(cardState, [stateMark(cardState, 6 * k), word], k)];
    if (node.activity !== "") {
      bar.push(
        ui.box({ grow: 1, shrink: true, minW: 0, clip: true }, [
          ui.text("{1}", { size: fs(11), color: "text-weak", truncate: true }, node.activity),
        ])
      );
    } else {
      bar.push(ui.spacer());
    }
    // The conversation already on screen needs no button to reach it.
    if (!isCurrent) {
      bar.push(
        ui.box(
          {
            w: 18 * k,
            h: 18 * k,
            center: true,
            radius: 4 * k,
            hover: "surface-hover",
            role: "button",
            focusable: true,
            help: T("detail.open"),
            label: T("detail.open"),
            onPress: () => {
              deps.openNode(node.id, key);
            },
          },
          [ui.icon("outline-arrow-up-right", { size: fs(12), color: "icon-base" })]
        )
      );
    }
    if (node.role !== "main" && cardState !== "running" && !isCurrent) {
      bar.push(
        ui.box(
          {
            w: 18 * k,
            h: 18 * k,
            center: true,
            radius: 4 * k,
            hover: "surface-hover",
            help: T("fold.one"),
            label: T("fold.one"),
            onPress: () => {
              state.folded[node.id] = true;
              foldVer += 1;
              bump();
            },
          },
          [ui.icon("chevron-down", { size: fs(12), color: "icon-weak" })]
        )
      );
    }
    const help = node.preview !== "" ? node.preview : undefined;
    // The detail popover anchors to the card itself: the host does not resolve the key of a memo's outermost
    // element, which this pinned wrapper is. It also paints the card's solid base: the selected and hover fills are
    // tints, and alone they let the grid and a theme's wallpaper through.
    return ui.row({ key: "at:" + key, pin: { left: ox + card.x * k, top: oy + card.y * k }, w: CARD_W * k, h: card.height * k, radius: 10 * k, fill: cardFill(), shadow: "raised" }, [
      ui.col(
        defined({
          key: key,
          w: "full",
          h: "full",
          gradient: isCurrent ? [`${accentHex()}38`, `${accentHex()}0A`] : undefined,
          angle: isCurrent ? 180 : undefined,
          hover: "surface-hover",
          border: isCurrent ? "accent" : cardState === "error" ? "status-danger" : cardState === "attention" ? "status-warning" : "border-base",
          radius: 10 * k,
          clip: true,
          role: "button",
          focusable: true,
          label: node.title,
          onPress: () => {
            deps.openDetail(node.id, key, "right");
          },
        }),
        [
          ui.col({ w: "full", grow: 1, px: 8 * k, pt: 6 * k, gap: 1 * k, clip: true }, top),
          ui.row(defined({ w: "full", h: 26 * k, px: 8 * k, gap: 5 * k, align: "center", help: help }), bar),
        ]
      ),
    ]);
  }

  function foldCard(card, k, ox, oy) {
    const fold = card.fold;
    const fs = (n) => Math.max(6, n * k);
    let names = fold.previews.join(" / ");
    if (fold.memberIds.length > fold.previews.length) {
      names += ` +${fold.memberIds.length - fold.previews.length}`;
    }
    const bar = [
      ui.icon("checklist", { size: fs(12), color: "text-interactive" }),
      ui.text("{1}", { size: fs(11), color: "text-interactive" }, T("fold.open")),
      ui.spacer(),
    ];
    if (fold.errorCount > 0) {
      bar.push(ui.text("{1}", { size: fs(11), color: "status-danger" }, T("fold.errors", { count: fold.errorCount })));
    }
    return ui.col(
      {
        key: card.id,
        pin: { left: ox + card.x * k, top: oy + card.y * k },
        w: CARD_W * k,
        h: card.height * k,
        // Not a background token: themes with a wallpaper draw those see-through.
        fill: cardFill(),
        hover: "surface-hover",
        border: "border-base",
        radius: 10 * k,
        shadow: "raised",
        clip: true,
        role: "button",
        focusable: true,
        label: T("fold.expand"),
        onPress: () => {
          state.expanded[card.id] = true;
          for (const id of fold.memberIds) {
            delete state.folded[id];
          }
          foldVer += 1;
          bump();
        },
      },
      [
        ui.col({ w: "full", grow: 1, px: 8 * k, pt: 6 * k, gap: 2 * k, clip: true }, [
          ui.row({ h: 16 * k, gap: 4 * k, align: "center" }, [
            statePill("done", [
              ui.icon("check-small", { size: fs(11), color: "status-success" }),
              ui.text("{1}", { size: fs(10), weight: "medium", color: "text-strong" }, T("fold.completed", { count: fold.count })),
            ], k),
          ]),
          ui.text("{1}", { size: fs(12), weight: "medium", color: "text-strong", truncate: true }, names),
        ]),
        ui.row({ w: "full", h: 26 * k, px: 8 * k, gap: 5 * k, align: "center" }, bar),
      ]
    );
  }

  /** Per-card memo versions: a card rebuilds only when its own data (or geometry, theme or locale) changes. */
  function cardVersion(card, k, sessionId, env) {
    // The part that only a new layout changes is joined once: a layout's cards are never written to.
    if (card.base === undefined) {
      const node = card.node;
      const fold = card.fold;
      const own =
        card.kind === "fold"
          ? [fold.count, fold.errorCount, fold.previews.join("/"), fold.memberIds.join(",")]
          : [node.status, node.role, node.title, node.activity, node.preview, JSON.stringify(node.model ?? null)];
      card.base = [card.kind, card.x, card.y, card.lines, card.height].concat(own).join("|");
    }
    return card.kind === "fold"
      ? `${card.base}|${k}|${env}`
      : `${card.base}|${k}|${env}|${card.id === sessionId ? 1 : 0}|${nodeStats(card.node)}`;
  }

  function zoomFor(s, layout, viewW, viewH) {
    const fit = Graph.fitView(layout, { width: viewW, height: viewH });
    const fitKey = viewW + "x" + viewH + ":" + layout.width + "x" + layout.height + ":" + layout.cards.length;
    const changed = s.lastFitKey !== undefined && s.lastFitKey !== fitKey;
    if (changed && s.cam.drag) {
      s.cam.missed = true;
      return s.cam.k;
    }
    s.lastFitKey = fitKey;
    if (!s.cam.touched && prefs().autofit !== false) {
      return fit;
    }
    if (s.cam.k === undefined) {
      s.cam.k = fit;
    }
    // Responsive even after zoom/pan: when the panel or the graph itself changed, never stay zoomed past the
    // fit that shows every card whole (no cut cards in either camera). A zoom with no change in between holds.
    if (changed && s.cam.k > fit) {
      s.cam.k = fit;
      s.refit = true;
    }
    return s.cam.k;
  }

  // ----------------------------------------------------------------------------------------------------------------
  // The plugin's own camera: screen = (bx, by) + k * world.

  // Ported from the retired Luau tree (2026-12-08): keep a margin of the graph
  // on screen so a drag or zoom can never pan the whole world out of the viewport.
  const PAN_KEEP = 72;

  function clampCamera(bx, by, k, lw, lh, vw, vh) {
    const w = lw * k;
    const h = lh * k;
    return [Math.min(vw - PAN_KEEP, Math.max(PAN_KEEP - w, bx)), Math.min(vh - PAN_KEEP, Math.max(PAN_KEEP - h, by))];
  }

  function keepInView(s, bx, by, k) {
    const shown = s.shown;
    if (!shown || shown.lw === undefined) {
      return [bx, by];
    }
    return clampCamera(bx, by, k, shown.lw, shown.lh, shown.w, shown.h);
  }

  /**
   * Freezes the camera where it is drawn, so autofit stops following once the reader moves it. Once the camera
   * is held, later wheel or drag events in the same frame keep accumulating on state: resetting to s.shown
   * would discard every event before the deferred repaint but the last.
   */
  function holdCamera(s) {
    if (s.cam.touched && s.cam.k !== undefined && s.cam.bx !== undefined && s.cam.by !== undefined) {
      return;
    }
    const shown = s.shown;
    s.cam.k = shown.k;
    s.cam.bx = shown.bx;
    s.cam.by = shown.by;
    s.cam.touched = true;
  }

  let cameraScheduled = false;
  function bumpCamera() {
    if (cameraScheduled) {
      return;
    }
    cameraScheduled = true;
    // At the end of the event batch, before the frame commits: one redraw per frame, no 24 ms cap.
    task.defer(() => {
      cameraScheduled = false;
      camera.Fire();
    });
  }

  /** Zooms by `factor` keeping the world point under (px, py) in place. */
  function zoomAt(s, factor, px, py, immediate) {
    holdCamera(s);
    const k = s.cam.k;
    const nextK = Math.min(Math.max(k * factor, ZOOM_MIN), ZOOM_MAX);
    if (nextK === k) {
      return;
    }
    const wx = (px - s.cam.bx) / k;
    const wy = (py - s.cam.by) / k;
    s.cam.k = nextK;
    [s.cam.bx, s.cam.by] = keepInView(s, px - wx * nextK, py - wy * nextK, nextK);
    if (immediate) {
      camera.Fire();
    } else {
      bumpCamera();
    }
  }

  function onPointerDown(s, event) {
    if (!isTable(event) || (event.button !== "left" && event.button !== "middle")) {
      return;
    }
    holdCamera(s);
    s.cam.drag = { x: event.x, y: event.y, bx: s.cam.bx, by: s.cam.by };
  }
  function onPointerMove(s, event) {
    const drag = s.cam.drag;
    if (!drag || !isTable(event)) {
      return;
    }
    // A release outside the panel never reaches onPointerUp: no button down means the drag is over.
    if (typeof event.buttons === "number" && (event.buttons & 5) === 0) {
      onPointerUp(s);
      return;
    }
    const [nx, ny] = keepInView(s, drag.bx + (event.x - drag.x), drag.by + (event.y - drag.y), s.cam.k);
    if (Math.abs(nx - s.cam.bx) < 0.5 && Math.abs(ny - s.cam.by) < 0.5) {
      return;
    }
    s.cam.bx = nx;
    s.cam.by = ny;
    bumpCamera();
  }
  function onPointerUp(s) {
    s.cam.drag = undefined;
    if (s.cam.missed) {
      s.cam.missed = false;
      bumpCamera();
    }
  }
  function onScroll(s, event) {
    if (!isTable(event)) {
      return;
    }
    const dx = Number(event.dx) || 0;
    const dy = Number(event.dy) || 0;
    // The host reports a wheel turned towards the reader (scroll down) as a negative dy: the content follows it up.
    // Ctrl + wheel 由宿主用来缩放整个软件，这里不处理；只保留 Alt + wheel 缩放图。
    if (event.ctrl || event.mod) {
      return;
    }
    if (event.alt) {
      zoomAt(s, Math.exp(dy * WHEEL_ZOOM), Number(event.x) || s.shown.w / 2, Number(event.y) || s.shown.h / 2, false);
      return;
    }
    holdCamera(s);
    let tx = s.cam.bx;
    let ty = s.cam.by;
    // Shift turns a mouse wheel's vertical turn into a horizontal pan.
    if (event.shift && dx === 0) {
      tx += dy;
    } else {
      tx += dx;
      ty += dy;
    }
    const [nx, ny] = keepInView(s, tx, ty, s.cam.k);
    // Only skip when the clamp leaves the camera where it is: sub-pixel trackpad deltas must still add up.
    if (nx === s.cam.bx && ny === s.cam.by) {
      return;
    }
    s.cam.bx = nx;
    s.cam.by = ny;
    bumpCamera();
  }

  /** The graph under the plugin's camera: a surface behind the cards takes drags and the wheel. */
  function surfaceBody(s, layout, props, viewW, viewH, k, view, env) {
    const cw = layout.width * k;
    const ch = layout.height * k;
    // While the reader drags, the camera is theirs: a card that appears meanwhile is panned to after the release.
    const dragging = s.cam.drag !== undefined;
    const fresh = [];
    if (!dragging) {
      const currentIds = {};
      for (const card of layout.cards) {
        currentIds[card.id] = true;
        if (s.seenInit && !s.seen[card.id]) {
          fresh.push(card);
        }
      }
      s.seen = currentIds;
      s.seenInit = true;
    } else if (layout.cards.some((card) => !s.seen[card.id])) {
      s.cam.missed = true;
    }
    let bx = s.cam.bx;
    let by = s.cam.by;
    if (!s.cam.touched || bx === undefined || by === undefined) {
      bx = (viewW - cw) / 2;
      by = Math.max(12, (viewH - ch) / 2);
    } else {
      // The reader moved the camera: keep their zoom, but never strand the graph. A resize recentres a graph
      // that fits the new size and re-clamps one that does not; a new card outside the viewport is panned into
      // view at the same zoom, and if the change left no card on screen, the nearest one is.
      const resized = s.shown.w !== viewW || s.shown.h !== viewH;
      const reshaped = s.shown.lw !== layout.width || s.shown.lh !== layout.height;
      if ((resized || s.refit) && cw <= viewW && ch <= viewH) {
        bx = (viewW - cw) / 2;
        by = Math.max(12, (viewH - ch) / 2);
      }
      [bx, by] = clampCamera(bx, by, k, layout.width, layout.height, viewW, viewH);
      const outside = fresh.filter((card) => !Graph.cardFullyVisible(bx, by, k, card, viewW, viewH));
      if (outside.length > 0) {
        const target = Graph.nearestCard(bx, by, k, outside, viewW, viewH);
        [bx, by] = Graph.panToShow(bx, by, k, target, viewW, viewH);
        [bx, by] = clampCamera(bx, by, k, layout.width, layout.height, viewW, viewH);
      }
      if ((resized || reshaped) && !dragging && layout.cards.length > 0 && !Graph.anyCardVisible(bx, by, k, layout.cards, viewW, viewH)) {
        const target = Graph.nearestCard(bx, by, k, layout.cards, viewW, viewH);
        [bx, by] = Graph.panToShow(bx, by, k, target, viewW, viewH);
      }
      s.cam.bx = bx;
      s.cam.by = by;
    }
    s.refit = false;
    s.shown = { k: k, bx: bx, by: by, w: viewW, h: viewH, lw: layout.width, lh: layout.height };
    const children = [];
    // The dot grid is one viewport (plus a cell) wide and slides by the pan modulo a cell, so it never re-rasterizes.
    const gw = Math.ceil((viewW + 2 * GRID) / 64) * 64;
    const gh = Math.ceil((viewH + 2 * GRID) / 64) * 64;
    const grid = dotsBackdrop(s, gw, gh, `${gw}:${gh}:${ink}`);
    if (grid) {
      const gx = (((bx % GRID) + GRID) % GRID) - GRID;
      const gy = (((by % GRID) + GRID) % GRID) - GRID;
      children.push(ui.image({ image: grid, pin: { left: gx, top: gy }, w: gw, h: gh, fit: "fill" }));
    }
    const image = edgesImage(s, layout, 1, `${layout.edgeSig}:1:${ink}`);
    if (image) {
      children.push(ui.image({ image: image, pin: { left: bx, top: by }, w: cw, h: ch, fit: "fill" }));
    }
    children.push(
      ui.surface({
        key: "camera",
        pin: { left: 0, top: 0 },
        w: viewW,
        h: viewH,
        onPointerDown: (event) => onPointerDown(s, event),
        onPointerMove: (event) => onPointerMove(s, event),
        onPointerUp: () => onPointerUp(s),
        onScroll: (event) => onScroll(s, event),
      })
    );
    // The cards live in world coordinates (origin 0, 0) inside one clipped box pinned at (bx, by), and cards outside
    // the viewport plus a margin are not built. The box is one memo: a drag only moves it, unless a card comes in or
    // goes out. Inside, each card is memoized by its own data, geometry, zoom, theme and locale, so a poll that changes
    // one node rebuilds only that card (running durations ride the 1 Hz clock).
    const inView = [];
    let ids = "";
    for (const card of layout.cards) {
      const rect = Graph.cardRect(bx, by, k, card);
      if (rect.right > -CULL_MARGIN && rect.left < viewW + CULL_MARGIN && rect.bottom > -CULL_MARGIN && rect.top < viewH + CULL_MARGIN) {
        inView.push(card);
        ids += card.id + ",";
      }
    }
    const cards = view.Memo("memo:cards", `${s.derivedSeq}|${k}|${props.sessionId}|${env}|${clock.Version()}|${ids}`, () =>
      ui.box(
        { key: "cards", w: cw, h: ch },
        inView.map((card) =>
          view.Memo("memo:card:" + card.id, cardVersion(card, k, props.sessionId, env), () =>
            card.kind === "fold" ? foldCard(card, k, 0, 0) : agentCard(card, k, 0, 0, props.sessionId)
          )
        )
      )
    );
    children.push(ui.box({ key: "card-layer", pin: { left: bx, top: by }, w: cw, h: ch, clip: true }, [cards]));
    return ui.box({ w: "full", grow: 1, minH: 0, clip: true, key: "canvas" }, children);
  }

  /** Returns `[body, k]`. */
  function graphBody(s, family, tree, props, view, env) {
    const viewW = props.width;
    const viewH = Math.max(120, props.height - HEADER_H);
    const layout = derive(s, family, tree, props.sessionId, viewW);
    if (hasSurface) {
      const kk = zoomFor(s, layout, viewW, viewH);
      return [surfaceBody(s, layout, props, viewW, viewH, kk, view, env), kk];
    }
    const k = zoomFor(s, layout, viewW, viewH);
    const cw = layout.width * k;
    const ch = layout.height * k;
    const ox = Math.max(0, (viewW - cw) / 2);
    const oy = Math.max(12, (viewH - ch) / 2);
    const children = [];
    const rk = Math.max(0.05, Math.round(k * 20) / 20);
    const image = edgesImage(s, layout, rk, `${layout.edgeSig}:${rk}:${ink}`);
    if (image) {
      children.push(ui.image({ image: image, pin: { left: ox, top: oy }, w: cw, h: ch, fit: "fill" }));
    }
    for (const card of layout.cards) {
      if (card.kind === "fold") {
        children.push(foldCard(card, k, ox, oy));
      } else {
        children.push(agentCard(card, k, ox, oy, props.sessionId));
      }
    }
    // The dot grid covers the whole scroll area, behind the graph, so the panel's back is dotted too.
    const boxW = Math.max(viewW - 2, cw + 2 * ox);
    const boxH = Math.max(viewH - 2, ch + oy + 12);
    const grid = dotsBackdrop(s, boxW, boxH, `${boxW}:${boxH}:${ink}`);
    if (grid) {
      children.unshift(ui.image({ image: grid, pin: { left: 0, top: 0 }, w: boxW, h: boxH, fit: "fill" }));
    }
    const body = [ui.box({ w: boxW, h: boxH }, children)];
    return [ui.box({ w: "full", grow: 1, minH: 0, scrollX: true, scrollY: true, clip: true, key: "canvas" }, body), k];
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Tree view.

  function treeBody(tree, props, env) {
    const rows = [];
    function walk(node, depth) {
      rows.push({ node: node, depth: depth });
      if (node.children.length > 0 && !state.closed[node.id]) {
        for (const child of node.children) {
          walk(child, depth + 1);
        }
      }
    }
    walk(tree, 0);
    const current = props.sessionId;
    // In a narrow panel the title and the model keep the row; tokens and time are in the detail.
    const narrow = props.width < TIME_WIDE;
    function rowVersion(row) {
      const n = row.node;
      return `${narrow ? 1 : 0}|${n.status}|${n.title}|${n.activity}|${row.depth}|${state.closed[n.id] ? 1 : 0}|${n.id === current ? 1 : 0}|${n.children.length}|${n.prompt !== "" ? 1 : 0}|${env}|${nodeStats(n)}|${modelText(n)}`;
    }
    function buildRow(row) {
      const node = row.node;
      const cardState = Graph.stateOf(node.status);
      const key = "row:" + node.id;
      const open = !state.closed[node.id];
      const cells = [
        stateMark(cardState, 7),
        ui.box({ grow: 1, shrink: true, minW: 0, clip: true }, [
          ui.text("{1}", { size: 13, color: "text-strong", truncate: true }, node.title),
        ]),
      ];
      // A finished row says so with its dot; the title keeps that width.
      if (cardState !== "done") {
        cells.push(
          ui.box({ shrink: true, minW: 0, maxW: narrow ? 90 : 180, clip: true }, [
            ui.text("{1}", META, node.activity !== "" ? node.activity : stateWord(cardState)),
          ])
        );
      }
      const model = modelText(node);
      if (model !== "") {
        cells.push(
          ui.box({ shrink: true, minW: 0, maxW: narrow ? 120 : 160, px: 5, radius: 4, fill: "surface-2", clip: true, help: model }, [
            ui.text("{1}", { size: 11, color: "text-weak", truncate: true }, model),
          ])
        );
      }
      const stats = narrow ? "" : nodeStats(node);
      if (stats !== "") {
        cells.push(
          ui.box({ shrink: true, minW: 0, maxW: 150, clip: true }, [
            ui.text("{1}", { size: 11, color: "text-weak", mono: true, truncate: true }, stats),
          ])
        );
      }
      if (node.prompt !== "") {
        cells.push(
          ui.box(
            {
              w: 22,
              h: 22,
              center: true,
              radius: 4,
              hover: "surface-hover",
              revealOnHover: true,
              help: T("prompt.show"),
              label: T("prompt.show"),
              onPress: () => {
                deps.openPrompt(node.id);
              },
            },
            [ui.icon("speech-bubble", { size: 14, color: "icon-weak" })]
          )
        );
      }
      if (node.id === current) {
        cells.push(ui.box({ w: 22 }));
      } else {
        cells.push(
          ui.box(
            {
              w: 22,
              h: 22,
              center: true,
              radius: 4,
              hover: "surface-hover",
              role: "button",
              focusable: true,
              help: T("detail.open"),
              label: T("detail.open"),
              onPress: () => {
                deps.openNode(node.id, key);
              },
            },
            [ui.icon("outline-arrow-up-right", { size: 14, color: "icon-base" })]
          )
        );
      }
      if (node.children.length > 0) {
        cells.push(
          ui.iconButton({
            icon: open ? "chevron-down" : "chevron-right",
            size: "small",
            variant: "ghost",
            label: open ? T("collapse") : T("expand"),
            help: open ? T("collapse") : T("expand"),
            onPress: () => {
              if (open) {
                state.closed[node.id] = true;
              } else {
                delete state.closed[node.id];
              }
              bump();
            },
          })
        );
      } else {
        cells.push(ui.box({ w: 24 }));
      }
      // As on the cards, the popover's anchor is an element inside the memoized one, whose own key the host rewrites.
      const line = ui.row(
        TREE_ROW,
        {
          key: key,
          pl: 10 + row.depth * 18,
          selected: node.id === current,
          role: "button",
          focusable: true,
          label: node.title,
          onPress: () => {
            // Beside the panel, so the list stays readable.
          deps.openDetail(node.id, key, "left");
          },
        },
        cells
      );
      return ui.row({ key: "at:" + key, w: "full" }, [line]);
    }
    if (rows.length > 60 && typeof ui.virtualList === "function") {
      const ids = rows.map((row) => row.node.id);
      return ui.virtualList({
        key: "tree",
        w: "full",
        grow: 1,
        minH: 0,
        px: 6,
        py: 6,
        gap: 1,
        count: rows.length,
        estimatedRowHeight: 29,
        version: ids.join("|"),
        rowVersions: rows.map(rowVersion),
        rowKey: (index) => "row:" + rows[index].node.id,
        renderRow: (index) => buildRow(rows[index]),
      });
    }
    const nodes = ui.each(rows, (row) => "row:" + row.node.id, rowVersion, buildRow);
    return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, px: 6, py: 6, gap: 1, key: "tree" }, nodes);
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Timeline view: one section per batch of subagents, newest first, each with an axis that fills the panel.

  /** "14m" and "1h 5m" for axis marks: no zero units. */
  function tickLabel(ms) {
    return ms === 0 ? "0" : Text.duration(ms).replace(/ 0[sm]$/, "");
  }

  function whenLabel(ms, now) {
    const sameDay = i18n.Date(ms, "monthDay") === i18n.Date(now, "monthDay") && now - ms < 86400000;
    return i18n.Date(ms, sameDay ? "time" : "monthDayTime");
  }

  function timelineBody(family, tree, props, env) {
    const now = system.Now();
    family.wantRounds();
    const nodes = [];
    (function collect(node) {
      nodes.push(node);
      node.children.forEach(collect);
    })(tree);
    const roundsOf = (node) => Timeline.roundsNow(node, family.rounds[node.id]?.list, family.infos[node.id], now);
    const batches = Timeline.batches(
      nodes.filter((node) => node !== tree).map((node) => ({ node: node, rounds: roundsOf(node) })),
      now
    );
    if (batches.length === 0) {
      return ui.col({ w: "full", grow: 1, center: true, px: 24 }, [ui.text("{1}", { color: "text-weak" }, T("time.empty"))]);
    }

    const wide = props.width >= TIME_WIDE;
    const inner = Math.max(120, Math.floor(props.width) - 32);
    // Where the bars go inside a row: beside the names when there is room, the whole row otherwise.
    const plotX = wide ? TIME_NAMES : 0;
    const plotW = wide ? inner - TIME_NAMES - TIME_STATS : inner;
    const mainRounds = roundsOf(tree);

    const items = [];
    batches.forEach((batch, index) => {
      const ticks = Timeline.ticks(batch.end - batch.start, plotW, 56);
      const id = String(batch.start);
      items.push({ kind: "head", id: "head:" + id, batch: batch, ticks: ticks, first: index === 0 });
      const own = mainRounds.filter((r) => r[1] > batch.start && r[0] < batch.end);
      if (own.length > 0) {
        items.push({ kind: "row", id: `${id}:${tree.id}`, node: tree, rounds: own, batch: batch, ticks: ticks });
      }
      for (const row of batch.rows) {
        items.push({ kind: "row", id: `${id}:${row.node.id}`, node: row.node, rounds: row.rounds, batch: batch, ticks: ticks });
      }
      if (batch.last) {
        items.push({ kind: "last", id: "last:" + id, batch: batch });
      }
    });
    items.push({ kind: "legend", id: "legend" });

    const xOf = (batch, t) => ((Math.min(Math.max(t, batch.start), batch.end) - batch.start) / (batch.end - batch.start)) * plotW;

    function version(item) {
      const base = `${item.kind}|${item.first ? 1 : 0}|${wide ? 1 : 0}|${inner}|${env}`;
      const b = item.batch;
      if (!b) {
        return base;
      }
      const span = `${base}|${b.start}|${b.end}`;
      if (item.kind !== "row") {
        return `${span}|${b.rows.length}|${b.work}|${b.peak}|${b.live ? 1 : 0}|${b.last ? b.last.node.title + b.last.alone : ""}|${Math.floor(now / 60000)}`;
      }
      const n = item.node;
      return `${span}|${b.live ? 1 : 0}|${n.status}|${n.title}|${modelText(n)}|${item.rounds.join(";")}|${family.tools[n.id]?.version ?? -1}|${n.id === props.sessionId ? 1 : 0}|${b.last?.node === n ? b.last.from : 0}`;
    }

    function head(item) {
      const b = item.batch;
      const facts = [T("subagents", { count: b.rows.length })];
      if (b.peak > 1) {
        facts.push(T("time.peak", { count: b.peak }));
      }
      if (wide && b.rows.length > 1) {
        facts.push(T("time.work", { time: Text.duration(b.work) }));
      }
      // Without a column to its right, a label at the very end would be cut.
      const labels = item.ticks.filter((t) => wide || xOf(b, b.start + t) <= plotW - 28);
      const marks = labels.map((t, i) =>
        ui.box({ key: "t" + i, pin: { left: plotX + xOf(b, b.start + t), top: 0 } }, [
          ui.text("{1}", { size: 10, color: "text-weaker", tabular: true, noWrap: true }, tickLabel(t)),
        ])
      );
      return ui.col({ w: "full", px: 6, pt: item.first ? 8 : 22, gap: 6 }, [
        ui.row({ w: "full", gap: 8, align: "center" }, [
          ui.text("{1}", { size: 13, weight: "semibold", color: "text-strong", noWrap: true }, Text.duration(b.end - b.start)),
          ui.box({ grow: 1, shrink: true, minW: 0, clip: true, help: T("time.work", { time: Text.duration(b.work) }) }, [
            ui.text("{1}", META, facts.join(" · ")),
          ]),
          ui.text("{1}", { size: 12, color: "text-weak", noWrap: true }, whenLabel(b.start, now)),
        ]),
        ui.box({ w: inner, h: 13 }, marks),
      ]);
    }

    /** A session at work now was not in an older batch: there it shows as finished. */
    function stateIn(item) {
      const cardState = Graph.stateOf(item.node.status);
      return !item.batch.live && (cardState === "running" || cardState === "attention") ? "done" : cardState;
    }

    /** The bar of a row: its rounds, the tool calls inside them, and the stretch it ran alone. */
    function bar(item, h) {
      const node = item.node;
      const b = item.batch;
      const main = node === tree;
      const color = main ? "icon-weaker" : TIME_COLOR[stateIn(item)] ?? "icon-weaker";
      const barH = main ? 4 : h - 6;
      const top = (h - barH) / 2;
      const out = item.ticks.map((t, i) =>
        ui.box({ key: "g" + i, pin: { left: Math.min(xOf(b, b.start + t), plotW - 1), top: 0 }, w: 1, h: h, fill: "border-weak" })
      );
      const calls = main ? [] : Object.values(family.tools[node.id]?.calls ?? {});
      item.rounds.forEach((round, i) => {
        const x = xOf(b, round[0]);
        const w = Math.max(3, xOf(b, round[1]) - x);
        out.push(ui.box({ key: "r" + i, pin: { left: Math.min(x, plotW - 3), top: top }, w: w, h: barH, radius: Math.min(3, barH / 2), fill: color, opacity: main ? 0.6 : 0.3 }));
        Timeline.marks(calls, Math.max(round[0], b.start), Math.min(round[1], b.end), w, now).forEach((mark, j) => {
          out.push(ui.box({ key: `m${i}:${j}`, pin: { left: x + mark[0], top: top }, w: mark[1], h: barH, fill: color }));
        });
      });
      if (b.last && b.last.node === node) {
        const x = xOf(b, b.last.from);
        out.push(ui.box({ key: "alone", pin: { left: x, top: 0 }, w: plotW - x, h: h, radius: 4, border: "accent" }));
      }
      return ui.box({ w: plotW, h: h }, out);
    }

    function row(item) {
      const node = item.node;
      const main = node === tree;
      const current = node.id === props.sessionId;
      const cardState = stateIn(item);
      const key = "time:" + item.id;
      if (!main) {
        family.wantTools(node.id);
      }
      const worked = item.rounds.reduce((sum, r) => sum + (Math.min(r[1], item.batch.end) - Math.max(r[0], item.batch.start)), 0);
      const model = modelText(node);
      const name = [
        stateMark(cardState, 7),
        ui.box({ grow: 1, shrink: true, minW: 0, clip: true, help: node.title }, [
          ui.text("{1}", { size: 13, color: "text-strong", truncate: true }, node.title),
        ]),
      ];
      const time = ui.text("{1}", { size: 11, color: "text-weak", mono: true, noWrap: true }, Text.duration(worked));
      const modelLine = ui.box({ grow: 1, shrink: true, minW: 0, clip: true }, [ui.text("{1}", { size: 11, color: "text-weak", truncate: true }, model)]);
      const arrow = current
        ? ui.box({ w: 22, h: 22 })
        : ui.box(
            {
              w: 22,
              h: 22,
              center: true,
              radius: 4,
              hover: "surface-hover",
              role: "button",
              focusable: true,
              help: T("detail.open"),
              label: T("detail.open"),
              onPress: () => {
                deps.openNode(node.id, key);
              },
            },
            [ui.icon("outline-arrow-up-right", { size: 14, color: "icon-base" })]
          );
      const press = {
        key: key,
        w: "full",
        px: 6,
        radius: 4,
        hover: "surface-hover",
        press: "surface-press",
        selected: current,
        role: "button",
        focusable: true,
        label: node.title,
        onPress: () => {
          // Beside the panel, so the list stays readable.
          deps.openDetail(node.id, key, "left");
        },
      };
      const line = wide
        ? ui.row(Object.assign(press, { h: 42, align: "center" }), [
            ui.col({ w: TIME_NAMES, pr: 14, gap: 1 }, [ui.row({ w: "full", gap: 7, align: "center" }, name), ui.row({ w: "full", pl: 14 }, [modelLine])]),
            bar(item, 22),
            ui.row({ w: TIME_STATS, pl: 10, gap: 4, align: "center" }, [ui.box({ grow: 1 }, [time]), arrow]),
          ])
        : ui.col(Object.assign(press, { py: 5, gap: 2 }), [
            ui.row({ w: "full", gap: 7, align: "center" }, name.concat([arrow])),
            ui.row({ w: "full", pl: 14, gap: 8, align: "center" }, [modelLine, time]),
            bar(item, 18),
          ]);
      // As in the tree, the popover's anchor sits inside the memoized element.
      return ui.row({ key: "at:" + key, w: "full" }, [line]);
    }

    function last(item) {
      const l = item.batch.last;
      return ui.row({ w: "full", px: 6, pt: 4, gap: 7, align: "start" }, [
        ui.box({ w: 8, h: 8, mt: 4, radius: 2, border: "accent" }),
        ui.box({ grow: 1, shrink: true, minW: 0 }, [
          ui.text("{1}", { size: 12, color: "text-base" }, T("time.alone", { title: l.node.title, time: Text.duration(l.alone) })),
        ]),
      ]);
    }

    function legend() {
      const entry = (opacity, text) =>
        ui.row({ gap: 5, align: "center" }, [
          ui.box({ w: 12, h: 8, radius: 2, fill: "status-success", opacity: opacity }),
          ui.text("{1}", { size: 11, color: "text-weak", noWrap: true }, text),
        ]);
      return ui.row({ w: "full", px: 6, pt: 12, pb: 6, gap: 14, wrap: true }, [entry(0.3, T("time.legend.model")), entry(1, T("time.legend.tools"))]);
    }

    const build = (item) => (item.kind === "head" ? head(item) : item.kind === "row" ? row(item) : item.kind === "last" ? last(item) : legend());
    if (items.length > 60 && typeof ui.virtualList === "function") {
      return ui.virtualList({
        key: "timeline",
        w: "full",
        grow: 1,
        minH: 0,
        px: 10,
        py: 4,
        gap: 1,
        count: items.length,
        estimatedRowHeight: wide ? 43 : 64,
        version: items.map((item) => item.id).join("|"),
        rowVersions: items.map(version),
        rowKey: (index) => items[index].id,
        renderRow: (index) => build(items[index]),
      });
    }
    return ui.col({ w: "full", grow: 1, minH: 0, scrollY: true, px: 10, py: 4, gap: 1, key: "timeline" }, ui.each(items, (item) => item.id, version, build));
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Header and panel.

  /** The counts a header, strip or badge shows. */
  function statsKey(stats) {
    return stats ? `${stats.sessions}:${stats.attention ?? 0}:${stats.running}:${stats.failed}` : "";
  }

  function header(s, family, tree, stats, mode, k) {
    const title = [
      ui.icon("checklist", { size: 16, color: "icon-base" }),
      ui.text("{1}", { size: 13, weight: "semibold", color: "text-strong", noWrap: true }, T("panel.title")),
    ];
    if (tree && tree.title !== "") {
      title.push(ui.text("·", { color: "text-weaker" }));
      title.push(
        ui.box({ grow: 1, shrink: true, minW: 0, clip: true, help: tree.title }, [
          ui.text("{1}", { size: 13, color: "text-base", truncate: true }, tree.title),
        ])
      );
    } else {
      title.push(ui.spacer());
    }
    if (stats && stats.sessions > 0) {
      let count = T("subagents", { count: stats.sessions });
      const attention = stats.attention ?? 0;
      if (attention > 0) {
        count += " · " + T("attentionCount", { count: attention });
      }
      if (stats.running > 0) {
        count += " · " + T("count.running", { count: stats.running });
      }
      title.push(ui.text("{1}", { size: 12, color: "text-weak", noWrap: true }, count));
    }
    if (family && family.loading) {
      title.push(ui.box({ w: 28, h: 28, center: true }, [ui.loader({ size: 14 })]));
    } else {
      title.push(
        ui.iconButton({
          icon: "outline-rotate-clockwise",
          variant: "ghost",
          label: T("refresh"),
          help: T("refresh"),
          onPress: () => {
            if (family) {
              family.refresh();
            }
          },
        })
      );
    }

    const foldOn = prefs().fold === true;
    const controls = [
      ui.segmented({
        key: "mode",
        value: mode,
        items: [
          { id: "graph", icon: "branch", label: T("mode.graph") },
          { id: "tree", icon: "bullet-list", label: T("mode.tree") },
          { id: "time", icon: "clock", label: T("mode.time") },
        ],
        onChange: (event) => {
          if (Model.MODES.includes(event.value)) {
            setPref("mode", event.value);
          }
        },
      }),
      ui.text("{1}", { size: 12, color: "text-weak", noWrap: true }, T("mode." + mode)),
      ui.spacer(),
    ];
    // The timeline has nothing to fold.
    if (mode !== "time") {
      controls.push(ui.iconButton({
        icon: "checklist",
        variant: "ghost",
        pressed: foldOn,
        label: foldOn ? T("fold.unfoldAll") : T("fold.all"),
        help: foldOn ? T("fold.unfoldAll") : T("fold.all"),
        onPress: () => {
          const nextValue = !foldOn;
          if (!nextValue) {
            clearObject(state.folded);
          }
          clearObject(state.expanded);
          foldVer += 1;
          setPref("fold", nextValue);
          bump();
        },
      }));
    }
    if (mode === "graph" && k !== undefined) {
      const zoom = (factor) => {
        if (hasSurface) {
          // Around the middle of the view.
          zoomAt(s, factor, s.shown.w / 2, s.shown.h / 2, true);
          return;
        }
        s.cam.k = Math.min(Math.max(k * factor, ZOOM_MIN), ZOOM_MAX);
        s.cam.touched = true;
        camera.Fire();
      };
      controls.push(
        ui.iconButton({
          icon: "outline-magnifier-minus",
          variant: "ghost",
          label: T("zoom.out"),
          help: T("zoom.out"),
          disabled: k <= ZOOM_MIN + 0.001,
          onPress: () => {
            zoom(1 / 1.2);
          },
        })
      );
      controls.push(ui.box({ w: 40, center: true }, [ui.text("{1}%", { size: 12, color: "text-weak", tabular: true }, Math.floor(k * 100 + 0.5))]));
      controls.push(
        ui.iconButton({
          icon: "outline-magnifier-plus",
          variant: "ghost",
          label: T("zoom.in"),
          help: T("zoom.in"),
          disabled: k >= ZOOM_MAX - 0.001,
          onPress: () => {
            zoom(1.2);
          },
        })
      );
      controls.push(
        ui.iconButton({
          icon: "outline-maximize",
          variant: "ghost",
          label: T("fit"),
          help: T("fit"),
          onPress: () => {
            s.cam.touched = false;
            s.cam.k = undefined;
            s.cam.bx = undefined;
            s.cam.by = undefined;
            camera.Fire();
          },
        })
      );
    }
    return ui.col({ w: "full", h: HEADER_H - 1 }, [ui.row(HEADER_ROW, title), ui.row(HEADER_ROW, controls)]);
  }

  api.panel = function (view, props) {
    // Read so the panel redraws, and asks again, whenever a family changes.
    families.changed.Version();
    const family = families.of(props.sessionId);
    if (family) {
      family.ensurePolling(props.sessionId);
      family.wantContent();
      runClock(family);
    }
    const mode = Model.modeOf(prefs().mode);
    const env = look();
    if (mode === "time") {
      families.timing.Version();
    }
    const tree = family ? family.getTree() : undefined;
    const s = tree ? panelOf(tree.id, props.sessionId) : undefined;
    const version = [
      family ? family.version : "",
      s ? s.id : "",
      mode === "time" && family ? family.timingVersion : "",
      mode === "graph" ? camera.Version() : "",
      deps.uiChanged.Version(),
      clock.Version(),
      deps.prefs.Version(),
      env,
      Math.floor(props.width),
      Math.floor(props.height),
      props.sessionId,
    ].join(":");
    return view.Memo("panel", version, () => {
      let body;
      let k;
      if (family && family.failed && !tree) {
        body = ui.col({ w: "full", grow: 1, center: true, gap: 8 }, [
          ui.text("{1}", { color: "text-weak" }, T("error.body")),
          ui.button({
            text: T("retry"),
            icon: "outline-rotate-clockwise",
            size: "small",
            onPress: () => {
              family.refresh();
            },
          }),
        ]);
      } else if (!tree) {
        body = ui.col({ w: "full", grow: 1, center: true }, [ui.shimmer(T("loading.title"), { color: "text-weak" })]);
      } else if (mode === "graph") {
        [body, k] = graphBody(s, family, tree, props, view, env);
      } else if (mode === "time") {
        body = timelineBody(family, tree, props, `${env}:${family.id}`);
      } else {
        body = treeBody(tree, props, env);
      }
      const stats = tree ? family.stats : undefined;
      const facts = [mode, k ?? "", prefs().fold === true ? 1 : 0, family && family.loading ? 1 : 0, statsKey(stats), tree ? tree.title : "", env, family ? family.id : "", s ? s.id : ""];
      const children = [view.Memo("memo:header", facts.join("|"), () => header(s, family, tree, stats, mode, k)), ui.divider()];
      if (family && family.failed && tree) {
        children.push(
          ui.row({ w: "full", px: 10, py: 6, gap: 8, align: "center", fill: "status-danger-bg" }, [
            ui.box({ grow: 1, shrink: true, minW: 0 }, [ui.text("{1}", { size: 12, color: "text-base" }, T("error.body"))]),
            ui.button({
              text: T("retry"),
              size: "small",
              variant: "neutral",
              onPress: () => {
                family.refresh();
              },
            }),
          ])
        );
      }
      if (family && family.partial === true) {
        children.push(
          ui.row({ w: "full", px: 10, py: 4, gap: 6, align: "center", fill: "status-warning-bg" }, [
            ui.text("{1}", { size: 11, color: "text-weak" }, T("partial")),
          ])
        );
      }
      children.push(body);
      return ui.col({ w: "full", h: "full" }, children);
    });
  };

  // ----------------------------------------------------------------------------------------------------------------
  // Composer strip and titlebar badge slots.

  /** `composer.before` slot: a compact strip above the composer when the session has subagents. */
  api.composerStrip = function (view, props) {
    if (!props || props.draft === true) {
      return null;
    }
    const sessionId = props.sessionId;
    if (typeof sessionId !== "string" || sessionId === "") {
      return null;
    }
    // Read so the slot redraws with them.
    families.changed.Version();
    deps.uiChanged.Version();
    deps.prefs.Version();
    if (prefs().composerStrip === false) {
      return null;
    }
    const family = families.of(sessionId);
    const tree = family.getTree();
    const stats = family.stats;
    if (!tree || !stats || stats.sessions <= 0) {
      return null;
    }
    return view.Memo("memo:strip", `${sessionId}|${statsKey(stats)}|${look()}`, () => strip(sessionId, stats));
  };

  function strip(sessionId, stats) {
    const parts = [T("subagents", { count: stats.sessions })];
    const attention = stats.attention ?? 0;
    if (attention > 0) {
      parts.push(T("attentionCount", { count: attention }));
    }
    if (stats.running > 0) {
      parts.push(T("count.running", { count: stats.running }));
    }
    const text = parts.join(" · ");
    const key = "taskgraph-composer-" + sessionId;
    // The slot's root element takes the slot's own id, so the keyed button sits inside a wrapper.
    return ui.row({ align: "center" }, [
      ui.row(
        {
          key: key,
          gap: 6,
          px: 8,
          h: 26,
          radius: 6,
          align: "center",
          hover: "surface-hover",
          press: "surface-press",
          role: "button",
          focusable: true,
          label: text,
          help: T("composer.strip.help"),
          onPress: () => {
            deps.openTasks();
          },
        },
        [
          ui.icon("checklist", { size: 12, color: "icon-weak" }),
          ui.text("{1}", { size: 12, color: "text-weak", noWrap: true }, text),
        ]
      ),
    ]);
  }

  /** `titlebar.end` slot: "N running / M failed" badge, only while any subagent needs attention, is running or failed. */
  api.titlebarBadge = function (view, props) {
    if (!props) {
      return null;
    }
    const sessionId = props.sessionId;
    if (typeof sessionId !== "string" || sessionId === "") {
      return null;
    }
    // Read so the slot redraws with them.
    families.changed.Version();
    deps.uiChanged.Version();
    deps.prefs.Version();
    if (prefs().titlebarBadge === false) {
      return null;
    }
    const family = families.of(sessionId);
    const tree = family.getTree();
    const stats = family.stats;
    const attention = stats ? stats.attention ?? 0 : 0;
    if (!tree || !stats || (attention <= 0 && stats.running <= 0 && stats.failed <= 0)) {
      return null;
    }
    return view.Memo("memo:badge", `${sessionId}|${statsKey(stats)}|${look()}`, () => badge(sessionId, stats));
  };

  function badge(sessionId, stats) {
    const attention = stats.attention ?? 0;
    const parts = [];
    if (attention > 0) {
      parts.push(T("attentionCount", { count: attention }));
    }
    if (stats.running > 0) {
      parts.push(T("count.running", { count: stats.running }));
    }
    if (stats.failed > 0) {
      parts.push(T("count.failed", { count: stats.failed }));
    }
    const text = parts.join(" · ");
    const key = "taskgraph-titlebar-" + sessionId;
    // The slot's root element takes the slot's own id, so the keyed clickable box sits inside a wrapper.
    return ui.row({ align: "center" }, [
      ui.box(
        {
          key: key,
          px: 2,
          py: 1,
          radius: 6,
          hover: "surface-hover",
          press: "surface-press",
          role: "button",
          focusable: true,
          label: text,
          help: T("titlebar.title"),
          onPress: () => {
            deps.openTasks();
          },
        },
        [ui.badge({ text: text, variant: stats.failed > 0 ? "danger" : "accent", icon: "checklist" })]
      ),
    ]);
  }

  // ----------------------------------------------------------------------------------------------------------------
  // Node detail popover and prompt dialog.

  const GRID_LABEL = Object.freeze({ size: 12, color: "text-weak", w: 72 });
  const GRID_VALUE = Object.freeze({ size: 12, color: "text-base", truncate: true });
  function gridRow(label, value) {
    return ui.row({ w: "full", gap: 8, align: "center", h: 20 }, [
      ui.text("{1}", GRID_LABEL, label),
      typeof value === "string" ? ui.box({ grow: 1, shrink: true, minW: 0, clip: true }, [ui.text("{1}", GRID_VALUE, value)]) : value,
    ]);
  }

  /** `tick`: the open popover's clock, for the duration of a running node. */
  api.detail = function (view, props, tick) {
    families.changed.Version();
    const data = props.data ?? {};
    const family = families.find(data.id);
    if (family) {
      family.wantContent();
    }
    const version = [data.id, data.current, data.unreachable, tick, family ? family.version : "", look()].join("|");
    return view.Memo("memo:detail", version, () => detail(family, data));
  };

  function detail(family, data) {
    const id = data.id;
    const node = family && typeof id === "string" ? Model.find(family.getTree(), id) : undefined;
    if (!node) {
      return ui.col({ pad: 12 }, [ui.text("{1}", { color: "text-weak" }, T("unavailable"))]);
    }
    const cardState = Graph.stateOf(node.status);
    const rows = [
      ui.text("{1}", { size: 11, weight: "medium", color: "text-weaker" }, T("detail.title")),
      ui.row({ w: "full", gap: 6, align: "center" }, [
        ui.icon(node.role === "main" ? "speech-bubble" : "checklist", { size: 14, color: "icon-base" }),
        ui.box({ grow: 1, shrink: true, minW: 0 }, [
          ui.text("{1}", { size: 13, weight: "semibold", color: "text-strong", wrap: true, w: "full" }, node.title),
        ]),
      ]),
    ];
    if (node.activity !== "") {
      rows.push(ui.text("{1}", { size: 12, color: "text-interactive", wrap: true, w: "full" }, node.activity));
    }
    if (node.preview !== "") {
      rows.push(ui.box({ w: "full", maxH: 64, clip: true }, [ui.text("{1}", { size: 12, color: "text-weak", wrap: true, w: "full" }, node.preview)]));
    }
    rows.push(ui.divider());
    rows.push(gridRow(T("detail.state"), ui.row({ gap: 6, align: "center" }, [stateMark(cardState, 7), ui.text("{1}", GRID_VALUE, stateWord(cardState))])));
    rows.push(gridRow(T("detail.mode"), node.role === "subagent" ? T("mode.continuable") : kindLabel(node)));
    if (node.role !== "main") {
      rows.push(gridRow(T("detail.agent"), node.agent));
    }
    const model = modelText(node);
    if (model !== "") {
      rows.push(gridRow(T("detail.model"), model));
      const provider = modelInfo(node).providerName ?? node.model.providerID;
      if (provider !== "") {
        rows.push(gridRow(T("detail.provider"), provider));
      }
    }
    const total = tokenTotal(node);
    if (total > 0) {
      rows.push(gridRow(T("detail.tokens"), Text.tokens(total)));
    }
    const cache = tokenCache(node);
    if (cache > 0) {
      rows.push(gridRow(T("detail.cache"), Text.tokens(cache)));
    }
    if (node.startedAt > 0) {
      const elapsed = (node.endedAt ?? system.Now()) - node.startedAt;
      if (elapsed > 0) {
        rows.push(gridRow(T("detail.duration"), Text.duration(elapsed)));
      }
    }
    if (data.unreachable) {
      rows.push(ui.text("{1}", { size: 11, color: "text-weaker", wrap: true }, T("detail.notInTab")));
    }
    const actions = [];
    // The same button as the card's; the conversation already on screen needs none.
    if (!data.current) {
      actions.push(
        ui.button({
          text: T("detail.open"),
          icon: "outline-arrow-up-right",
          size: "small",
          variant: "contrast",
          // A host that cannot reach the session says so above and the button stays disabled.
          disabled: data.unreachable === true,
          onPress: () => {
            deps.openTranscript(node.id, node.role);
          },
        })
      );
    }
    if (node.prompt !== "") {
      actions.push(
        ui.button({
          text: T("prompt.show"),
          icon: "speech-bubble",
          size: "small",
          variant: "neutral",
          onPress: () => {
            deps.openPrompt(node.id);
          },
        })
      );
    }
    actions.push(
      ui.button({
        text: T("detail.copy"),
        icon: "outline-copy",
        size: "small",
        variant: "ghost",
        onPress: () => {
          system.CopyText(node.id);
          toast.Success(T("detail.copied"), node.id);
        },
      })
    );
    rows.push(ui.row({ w: "full", gap: 6, pt: 4, wrap: true }, actions));
    const content = ui.col({ w: "full", pad: 12, gap: 6, maxH: 520, scrollY: true }, rows);
    // The host gives a popover no card: this is the plugin's own frame, as Pond does.
    return ui.frame({ key: "detail", w: 300, maxH: 520, fill: "surface-1", radius: 12, border: "border-weak", shadow: "floating", clip: true }, [content]);
  }

  api.prompt = function (view, props) {
    families.changed.Version();
    const id = (props.data ?? {}).id;
    const family = families.find(id);
    if (family) {
      family.wantContent();
    }
    return view.Memo("memo:prompt", [id, family ? family.version : "", look()].join("|"), () => promptBody(family, id));
  };

  function promptBody(family, id) {
    const node = family && typeof id === "string" ? Model.find(family.getTree(), id) : undefined;
    const prompt = family && typeof id === "string" ? family.prompts[id] : undefined;
    const title = node ? node.title : T("prompt.title");
    let body;
    if (prompt === undefined || prompt === null) {
      body = ui.shimmer(T("loading.title"), { color: "text-weak" });
    } else if (prompt === "") {
      body = ui.text("{1}", { color: "text-weak" }, T("prompt.none"));
    } else {
      body = ui.markdown({ source: prompt, selectable: true, size: 13 });
    }
    return ui.col({ w: "full", h: "full" }, [
      ui.dialogHeader(defined({ title: title, description: node ? `${T("prompt.title")} · ${node.agent}` : undefined })),
      ui.col({ w: "full", grow: 1, shrink: true, minH: 0, scrollY: true, px: 20, pb: 20, pt: 4 }, [body]),
    ]);
  }

  // Internal state for the acyclicity test; not part of the UI API.
  Object.defineProperty(api, "_state", { value: { cameras: cameras, panels: panels } });

  return api;
};

module.exports = View;
