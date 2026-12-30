// The OpenCode Go plan name: Go, Go Plus or Go Teams. The server's usage limits payload carries only the
// meters, so the product comes from the Console account the workspace is signed in to
// (`GET /api/go/status`). The token is the OpenCode account already stored by the server: read once per
// refresh through the server, sent only to opencode.ai, never saved or logged. A failure keeps the last
// known name, and Go when there is none. `/api/credential` lists every stored credential, so the lookup
// only runs when `enabled()` says the user turned the plan name on (off by default); otherwise the
// label stays Go and nothing is read.

const Plan = {};

Plan.LABELS = Object.freeze({ go: "Go", "go-plus": "Go Plus", "go-teams": "Go Teams" });

Plan.labelFor = function labelFor(product) {
  if (typeof product === "string" && Object.prototype.hasOwnProperty.call(Plan.LABELS, product)) {
    return Plan.LABELS[product];
  }
  return "Go";
};

// The body of /api/go/status (object or JSON text), or undefined when it isn't the expected product payload.
Plan.parseStatus = function parseStatus(raw) {
  let info = raw;
  if (typeof raw === "string") {
    try {
      info = JSON.parse(raw);
    } catch (err) {
      return undefined;
    }
  }
  if (!info || typeof info !== "object" || typeof info.product !== "string") {
    return undefined;
  }
  const term = typeof info.termEndsAt === "string" ? Date.parse(info.termEndsAt) : Number.NaN;
  return {
    product: info.product,
    label: Plan.labelFor(info.product),
    termEndsAt: Number.isFinite(term) ? term : undefined,
  };
};

// The Console server from the credential metadata, only when it is an https opencode.ai host.
Plan.consoleBase = function consoleBase(meta) {
  const raw = meta && typeof meta.server === "string" && meta.server !== "" ? meta.server : "https://opencode.ai/console";
  const trimmed = raw.replace(/\/+$/, "");
  let url;
  try {
    url = new URL(trimmed);
  } catch (err) {
    return undefined;
  }
  if (url.protocol !== "https:") {
    return undefined;
  }
  if (url.hostname !== "opencode.ai" && !url.hostname.endsWith(".opencode.ai")) {
    return undefined;
  }
  if (url.hostname === "console.opencode.ai") {
    return "https://opencode.ai/console";
  }
  return trimmed;
};

// The active OpenCode account connection from /api/credential's list.
Plan.credential = function credential(payload) {
  const list = Array.isArray(payload) ? payload : payload && Array.isArray(payload.data) ? payload.data : [];
  return list.find(
    (c) =>
      c &&
      c.integrationID === "opencode" &&
      c.active !== false &&
      c.value &&
      c.value.type === "oauth" &&
      typeof c.value.access === "string" &&
      c.value.access !== "",
  );
};

Plan.new = function create(ctx, enabled) {
  const server = ctx.GetService("Server");
  const http = ctx.GetService("Http");
  const system = ctx.GetService("System");
  const changed = ctx.CreateSignal();
  let label = "Go";
  let product = undefined;
  let termEndsAt = undefined;
  let updatedAt = 0;
  let loading = false;
  let disposed = false;
  const self = {};
  self.changed = changed;

  self.label = function currentLabel() {
    return label;
  };

  self.product = function currentProduct() {
    return product;
  };

  self.info = function info() {
    return { label: label, product: product, termEndsAt: termEndsAt, updatedAt: updatedAt === 0 ? undefined : updatedAt };
  };

  function on() {
    return typeof enabled !== "function" || enabled() !== false;
  }

  function reset() {
    if (label === "Go" && product === undefined && termEndsAt === undefined) {
      return;
    }
    label = "Go";
    product = undefined;
    termEndsAt = undefined;
    updatedAt = 0;
    changed.Fire();
  }

  async function read() {
    if (!on()) {
      reset();
      return;
    }
    if (loading || disposed) {
      return;
    }
    loading = true;
    try {
      const res = await server.RequestAsync("GET", "/api/credential");
      if (disposed || !res || !res.ok) {
        return;
      }
      const cred = Plan.credential(res.json);
      if (!cred) {
        return;
      }
      const meta = cred.value.metadata && typeof cred.value.metadata === "object" ? cred.value.metadata : {};
      const base = Plan.consoleBase(meta);
      if (base === undefined) {
        return;
      }
      const headers = { Authorization: "Bearer " + cred.value.access, Accept: "application/json" };
      if (typeof meta.orgID === "string" && meta.orgID !== "") {
        headers["x-org-id"] = meta.orgID;
      }
      const answer = await http.FetchAsync({ url: base + "/api/go/status", headers: headers, timeout: 20 });
      if (disposed || !answer || !answer.ok) {
        return;
      }
      const parsed = Plan.parseStatus(answer.json !== undefined ? answer.json : answer.text);
      if (!parsed) {
        return;
      }
      const before = label + "|" + String(product) + "|" + String(termEndsAt);
      label = parsed.label;
      product = parsed.product;
      termEndsAt = parsed.termEndsAt;
      updatedAt = system.Now();
      if (before !== label + "|" + String(product) + "|" + String(termEndsAt)) {
        changed.Fire();
      }
    } catch (err) {
      // Keep the last known name; Go is the fallback.
    } finally {
      loading = false;
    }
  }

  self.refresh = async function refresh() {
    await read();
  };

  // The plan rarely changes, so once at start and every 30 minutes is enough; read() does nothing
  // while the plan name is off.
  task.spawn(async () => {
    await read();
    while (!disposed) {
      await task.wait(1800);
      if (!disposed) {
        await read();
      }
    }
  });

  ctx.Disposing.Connect(() => {
    disposed = true;
  });

  return self;
};

module.exports = Plan;
