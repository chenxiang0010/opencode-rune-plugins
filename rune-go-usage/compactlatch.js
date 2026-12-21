// Keeps the session header chips compact for a short hold once the host asks for the compact form, so a
// narrow window cannot make them flip back and forth as the title fits and stops fitting. Pure: the caller
// supplies the clock, the timer functions and the redraw callback.

"use strict";

module.exports = { createCompactLatch };

function createCompactLatch(options) {
  const opts = options || {};
  const now = opts.now;
  const schedule = opts.schedule;
  const cancel = opts.cancel;
  const onChange = opts.onChange;
  const minHoldMs = opts.minHoldMs !== undefined ? opts.minHoldMs : 800;
  const oscillationMs = opts.oscillationMs !== undefined ? opts.oscillationMs : 1500;
  const maxHoldMs = opts.maxHoldMs !== undefined ? opts.maxHoldMs : 60000;

  const states = new Map();
  let disposed = false;

  function stateFor(key) {
    let st = states.get(key);
    if (!st) {
      st = { shown: undefined, hold: minHoldMs, holdUntil: 0, fullSince: undefined, compactSince: 0, timerId: null };
      states.set(key, st);
    }
    return st;
  }

  function cancelTimer(st) {
    if (st.timerId !== null) {
      const id = st.timerId;
      st.timerId = null;
      cancel(id);
    }
  }

  function resolve(key, hostCompact) {
    const t = now();
    const st = stateFor(key);

    if (hostCompact === true) {
      if (st.shown !== "compact") {
        // The full form was taken back almost at once: the header is oscillating, so hold longer each time.
        // A full form that stayed up a while means a real resize, and the hold starts from the base again.
        const oscillating = st.shown === "full" && st.fullSince !== undefined && t - st.fullSince < oscillationMs;
        st.hold = oscillating ? Math.min(st.hold <= minHoldMs ? minHoldMs * 4 : st.hold * 2, maxHoldMs) : minHoldMs;
        st.shown = "compact";
        st.compactSince = t;
        // The hold counts from the switch: once the host has kept compact longer, full returns at once.
        st.holdUntil = t + st.hold;
      } else if (st.hold > minHoldMs && t - st.compactSince > maxHoldMs) {
        // The host itself kept the compact form for a long time: a narrow window, not a loop. Start afresh.
        st.hold = minHoldMs;
      }
      cancelTimer(st);
      return true;
    }

    // The host asks for the full form while the hold lasts: stay compact and ask for one redraw when it ends.
    if (st.shown === "compact" && t < st.holdUntil) {
      if (st.timerId === null) {
        st.timerId = schedule(() => {
          st.timerId = null;
          if (!disposed && typeof onChange === "function") {
            onChange();
          }
        }, st.holdUntil - t);
      }
      return true;
    }

    cancelTimer(st);
    if (st.shown !== "full") {
      st.shown = "full";
      st.fullSince = t;
    }
    return false;
  }

  function dispose() {
    disposed = true;
    for (const st of states.values()) {
      cancelTimer(st);
    }
    states.clear();
  }

  return { resolve: resolve, dispose: dispose };
}
