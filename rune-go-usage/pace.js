// When a reading may be asked for again: a fixed pause after a good one, a growing one after each failure in a row.
// Renders ask `due()` as often as they like; answers to a question that was replaced since are refused by `end`.

const M = {};

const RETRY = 5_000;
const MAX_RETRY = 300_000;

// `now()` is the clock in milliseconds; `pause` how long a good reading stays good.
M.new = function create(now, pause) {
  let gen = 0;
  let loading = false;
  let fails = 0;
  let nextAt = 0;
  const self = {};

  self.due = function due() {
    return !loading && now() >= nextAt;
  };

  // Milliseconds until the next reading may start.
  self.wait = function wait() {
    return Math.max(0, nextAt - now());
  };

  self.loading = function isLoading() {
    return loading;
  };

  self.fails = function failures() {
    return fails;
  };

  // Marks a reading as under way and returns its ticket.
  self.begin = function begin() {
    gen += 1;
    loading = true;
    return gen;
  };

  // Settles the reading `ticket`. False when it is no longer the current one: its answer must be dropped.
  self.end = function end(ticket, ok) {
    if (ticket !== gen) {
      return false;
    }
    loading = false;
    fails = ok ? 0 : fails + 1;
    nextAt = now() + (ok ? pause : Math.min(MAX_RETRY, RETRY * Math.pow(2, fails - 1)));
    return true;
  };

  // Another question: whatever is under way no longer counts, and a reading is due now.
  self.reset = function reset() {
    gen += 1;
    loading = false;
    fails = 0;
    nextAt = 0;
  };

  return self;
};

module.exports = M;
