// Context-usage ledger for long-running bot sessions.
//
// Every turn of a continuous session resends the whole context, so without a compact record the plugin
// cannot tell whether usage is still climbing, has plateaued, or has suddenly fallen because the host
// compacted the session on its own. This module keeps only that trend — peak, last reading, a throttled
// sample list and the detected compactions — as plain JSON that fits in the plugin store, and never needs
// the transcript itself to keep it.
//
// All functions are pure and immutable: they build a new ledger (sharing the entries they did not touch)
// and never mutate the ledger they were given, so a caller can keep using its previous snapshot until it
// saves the new one.
//
// Timestamps (`at`) are epoch seconds supplied by the caller, never read from Date.now() here: the
// plugin's existing compaction throttle already works in wall-clock seconds, and a supplied clock keeps
// every recording deterministic (and testable without faking timers).

const MAX_SAMPLES = 48;
const DROP_RATIO = 0.6;
const MIN_PEAK = 20000;

// One sample a minute, plus one on every compaction, bounds the record to roughly the last 48 minutes
// of readings while still marking each drop exactly when it happened.
const SAMPLE_INTERVAL_S = 60;
// Only the newest compactions matter for stats and for avoiding a duplicate detection, so the list is
// capped instead of growing with the life of the session.
const MAX_COMPACTIONS = 20;

function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The stored entry for a session, or undefined when the ledger has none. The own-property check keeps
// ids such as "constructor" from being mistaken for an entry through Object.prototype.
function entryOf(ledger, sessionId) {
	if (!isRecord(ledger) || !Object.prototype.hasOwnProperty.call(ledger, sessionId)) {
		return undefined;
	}
	const entry = ledger[sessionId];
	return isRecord(entry) ? entry : undefined;
}

function numberOr(value, fallback) {
	return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

// Entries loaded from the store may predate a field, so list fields are read defensively: a missing or
// malformed list reads as empty instead of breaking the recording that happens to load it.
function samplesOf(entry) {
	return entry !== undefined && Array.isArray(entry.samples) ? entry.samples : [];
}

function compactionsOf(entry) {
	return entry !== undefined && Array.isArray(entry.compactions) ? entry.compactions : [];
}

// A fresh empty ledger on every call, so no two callers can share (and mutate) a singleton object.
function empty() {
	return {};
}

// Records one usage reading for a session and returns the new ledger plus the event it detected, if any.
// A non-positive `used` is how the host reports "usage unknown", so it is ignored wholesale — the very
// same ledger comes back — instead of looking like a session that shrank to nothing. A drop below
// DROP_RATIO of a peak of at least MIN_PEAK is a host compaction: the event is kept,
// the peak restarts at the new size, and a sample is forced even inside the sampling interval so the
// drop is visible in the samples. Below MIN_PEAK a fall is ordinary small-session noise, not a fold.
// The limit is only overwritten by a positive one, because 0 likewise means "the host does not know it"
// and must not erase a limit learned earlier.
function record(ledger, sessionId, reading) {
	const used = reading?.used;
	if (typeof used !== "number" || !Number.isFinite(used) || used <= 0) {
		return { ledger, event: null };
	}
	const base = isRecord(ledger) ? ledger : {};
	const prev = entryOf(base, sessionId);
	const prevPeak = numberOr(prev?.peak, 0);
	const prevSamples = samplesOf(prev);
	const prevCompactions = compactionsOf(prev);
	const at = numberOr(reading.at, numberOr(prev?.at, 0));

	let event = null;
	let peak = Math.max(prevPeak, used);
	let compactions = [...prevCompactions];
	if (prev !== undefined && prevPeak >= MIN_PEAK && used < prevPeak * DROP_RATIO) {
		event = { kind: "compacted", from: prevPeak, to: used, at };
		peak = used;
		compactions = [...prevCompactions, [at, prevPeak, used]].slice(-MAX_COMPACTIONS);
	}

	const lastSample = prevSamples[prevSamples.length - 1];
	const lastSampleAt = Array.isArray(lastSample) ? lastSample[0] : undefined;
	const due =
		typeof lastSampleAt !== "number" || !Number.isFinite(lastSampleAt) || at - lastSampleAt >= SAMPLE_INTERVAL_S;
	let samples = prevSamples.slice(-MAX_SAMPLES);
	if (event !== null || due) {
		samples = [...prevSamples, [at, used]].slice(-MAX_SAMPLES);
	}

	const entry = {
		peak,
		last: used,
		at,
		samples,
		compactions,
	};
	const limit = numberOr(reading.limit, 0);
	const prevLimit = numberOr(prev?.limit, 0);
	if (limit > 0) {
		entry.limit = limit;
	} else if (prevLimit > 0) {
		entry.limit = prevLimit;
	}
	return { ledger: { ...base, [sessionId]: entry }, event };
}

// The aggregate a panel or a policy check needs, derived from the stored entry so callers never have to
// walk its tuples. A session with no entry reads as all zeros, which lets callers render "unknown"
// without branching on existence first.
function stats(ledger, sessionId) {
	const entry = entryOf(ledger, sessionId);
	if (entry === undefined) {
		return { peak: 0, last: 0, limit: 0, compactions: 0, lastCompactionAt: 0, samples: 0 };
	}
	const compactions = compactionsOf(entry);
	const lastCompaction = compactions[compactions.length - 1];
	const limit = numberOr(entry.limit, 0);
	return {
		peak: numberOr(entry.peak, 0),
		last: numberOr(entry.last, 0),
		limit: limit > 0 ? limit : 0,
		compactions: compactions.length,
		lastCompactionAt: Array.isArray(lastCompaction) ? numberOr(lastCompaction[0], 0) : 0,
		samples: samplesOf(entry).length,
	};
}

// A copy of the ledger holding only the sessions in keepIds, so finished or deleted sessions do not
// accumulate in the store forever. A Set keeps the membership test exact for ids like "constructor".
function prune(ledger, keepIds) {
	const keep = new Set(Array.isArray(keepIds) ? keepIds : []);
	const base = isRecord(ledger) ? ledger : {};
	let out = {};
	for (const id of Object.keys(base)) {
		if (keep.has(id)) {
			// The computed spread defines the id as a plain key even for "__proto__", which a direct
			// assignment would instead take as the new prototype of the result.
			out = { ...out, [id]: base[id] };
		}
	}
	return out;
}

// Records a compaction the plugin performed itself, as opposed to one record() detected. The peak is
// reset to the size after folding (0 when that size is unknown, which re-baselines the next reading
// instead of firing a second, phantom host-compaction event for the same fold). No sample is added:
// marking is not a usage reading, and samples stay reserved for record().
function markCompacted(ledger, sessionId, marking) {
	const base = isRecord(ledger) ? ledger : {};
	const prev = entryOf(base, sessionId);
	const at = numberOr(marking?.at, numberOr(prev?.at, 0));
	const usedAfter = numberOr(marking?.usedAfter, 0);
	const after = usedAfter > 0 ? usedAfter : 0;
	const from = numberOr(prev?.peak, 0);
	const entry = {
		peak: after,
		last: after > 0 ? after : numberOr(prev?.last, 0),
		at,
		samples: [...samplesOf(prev)],
		compactions: [...compactionsOf(prev), [at, from, after]].slice(-MAX_COMPACTIONS),
	};
	const prevLimit = numberOr(prev?.limit, 0);
	if (prevLimit > 0) {
		entry.limit = prevLimit;
	}
	return { ...base, [sessionId]: entry };
}

module.exports = {
	MAX_SAMPLES,
	DROP_RATIO,
	MIN_PEAK,
	empty,
	record,
	stats,
	prune,
	markCompacted,
};
