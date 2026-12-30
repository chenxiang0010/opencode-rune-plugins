// When to ask the server again for a chat it refused: later each time, and from the start once it is back.
// One chat's failures say nothing about another's.
const WAITS = [2, 5, 15, 60, 300];
exports.retries = (later, wake) => {
  const missed = new Map(); // session -> { n, rest }
  return {
    may: (sid) => { const m = missed.get(sid); return !m || !m.rest; },
    miss(sid) {
      const m = missed.get(sid) || { n: 0, rest: false };
      missed.set(sid, m); m.rest = true;
      const wait = WAITS[m.n++];
      if (wait) later(wait, () => { m.rest = false; wake(); });
      return m.n;
    },
    done: (sid) => { missed.delete(sid); },
    clear() { if (!missed.size) return; missed.clear(); wake(); },
  };
};
