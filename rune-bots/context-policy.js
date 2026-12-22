// When to fold a long-lived bot session, and how to react when folding fails or barely helps.
// A bot keeps one continuous session, and every turn resends the whole transcript, so a session
// that grows to hundreds of thousands of tokens makes each reply pay for all of it again. Folding
// early at a fixed cap bounds that cost even when the host does not report the
// model window; a ratio of a known window folds a small model sooner. An idle fold near the
// prompt-cache expiry spends a little now to avoid resending a cold, huge prompt later. The
// backoff ladder (60s, 300s, then 900s) stops a failing compact endpoint being hammered, and the
// refold floor stops re-folding a conversation that did not shrink: a fold that buys almost
// nothing would otherwise loop on every check and pay for the summarising call each time.

const DEFAULTS = {
	compactAt: 200000,
	ratio: 0.5,
	idleCompactAt: 100000,
	idleAfterS: 3000,
	fallbackLimit: 128000,
	backoffS: [60, 300, 900],
	refoldGrowth: 20000,
	minDropRatio: 0.9,
};

// Hosts report unknown sizes as 0, and callers may hand over NaN, Infinity, a negative or a
// non-number. Every such value is the unknown sentinel 0 here, so a missing measurement can
// never look like a huge (or a negative) one and trigger or suppress a fold by accident.
function num(value) {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

// Partial settings merged over DEFAULTS. A field left undefined keeps its default; a field given
// as an invalid number becomes 0 (handled by num), and compactAt keeps the literal "model".
// idleCompact is passed through untouched because only an explicit false disables the idle fold.
function resolveSettings(settings) {
	const raw = settings !== null && typeof settings === "object" ? settings : {};
	let compactAt = DEFAULTS.compactAt;
	if (raw.compactAt === "model") {
		compactAt = "model";
	} else if (raw.compactAt !== undefined) {
		compactAt = num(raw.compactAt);
	}
	const backoffS = Array.isArray(raw.backoffS) && raw.backoffS.length > 0 ? raw.backoffS.map((value) => num(value)) : DEFAULTS.backoffS.slice();
	return {
		compactAt: compactAt,
		ratio: raw.ratio === undefined ? DEFAULTS.ratio : num(raw.ratio),
		idleCompactAt: raw.idleCompactAt === undefined ? DEFAULTS.idleCompactAt : num(raw.idleCompactAt),
		idleAfterS: raw.idleAfterS === undefined ? DEFAULTS.idleAfterS : num(raw.idleAfterS),
		fallbackLimit: raw.fallbackLimit === undefined ? DEFAULTS.fallbackLimit : num(raw.fallbackLimit),
		backoffS: backoffS,
		refoldGrowth: raw.refoldGrowth === undefined ? DEFAULTS.refoldGrowth : num(raw.refoldGrowth),
		minDropRatio: raw.minDropRatio === undefined ? DEFAULTS.minDropRatio : num(raw.minDropRatio),
		idleCompact: raw.idleCompact,
	};
}

// The used-token count at which a session should be folded. With a known window the fold happens
// at whichever comes first: the fixed cap or the ratio of the window, so a small model folds
// before it overflows and a large one still folds at the fixed cap. With an unknown window the
// fixed cap alone rules, because a guessed window (the fallback) could fold far too early.
// "model" ignores the fixed cap and always uses the ratio, of the real window when known and of
// the fallback window when it is not.
function threshold(limit, settings) {
	const cfg = resolveSettings(settings);
	const knownLimit = num(limit);
	const windowSize = knownLimit > 0 ? knownLimit : cfg.fallbackLimit;
	if (cfg.compactAt === "model") {
		return Math.floor(windowSize * cfg.ratio);
	}
	if (knownLimit <= 0) {
		return cfg.compactAt;
	}
	return Math.min(cfg.compactAt, Math.floor(windowSize * cfg.ratio));
}

function initialState() {
	return {
		lastOkAt: 0,
		lastTryAt: 0,
		failures: 0,
		nextTryAt: 0,
		lastError: "",
		refoldFloor: 0,
		compactions: 0,
	};
}

// A fresh state built from the input without mutating it: unknown fields keep their defaults,
// numeric fields are normalised through num, and any extra caller fields survive the round trip.
function copyState(state) {
	const source = state !== null && typeof state === "object" ? state : {};
	const next = { ...initialState(), ...source };
	next.lastOkAt = num(next.lastOkAt);
	next.lastTryAt = num(next.lastTryAt);
	next.failures = num(next.failures);
	next.nextTryAt = num(next.nextTryAt);
	next.refoldFloor = num(next.refoldFloor);
	next.compactions = num(next.compactions);
	if (typeof next.lastError !== "string") {
		next.lastError = next.lastError === undefined || next.lastError === null ? "" : String(next.lastError);
	}
	return next;
}

// The fold decision for one check, in a fixed order of precedence: never interrupt a busy bot;
// with no usage measurement there is nothing to judge; a pending backoff is respected even over
// the threshold; the refold floor blocks a fold that last time bought almost nothing until the
// conversation has grown past it; then the size threshold; then the idle fold for a long-quiet
// session that is still worth folding before its prompt cache goes cold; otherwise wait.
function decide(input) {
	const opts = input !== null && typeof input === "object" ? input : {};
	const cfg = resolveSettings(opts.settings);
	const used = num(opts.used);
	const cutAt = threshold(opts.limit, opts.settings);
	const idleS = num(opts.idleS);
	const now = num(opts.now);
	const state = opts.state !== null && typeof opts.state === "object" ? opts.state : {};
	if (opts.busy) {
		return { action: "wait", reason: "busy", threshold: cutAt };
	}
	if (used <= 0) {
		return { action: "wait", reason: "unknown", threshold: cutAt };
	}
	if (now < num(state.nextTryAt)) {
		return { action: "wait", reason: "backoff", threshold: cutAt };
	}
	if (used < num(state.refoldFloor)) {
		return { action: "wait", reason: "refold", threshold: cutAt };
	}
	if (used >= cutAt) {
		return { action: "compact", reason: "threshold", threshold: cutAt };
	}
	if (cfg.idleCompact !== false && idleS >= cfg.idleAfterS && used >= cfg.idleCompactAt) {
		return { action: "compact", reason: "idle", threshold: cutAt };
	}
	return { action: "wait", reason: "below", threshold: cutAt };
}

// Records a failed fold attempt: the failure count climbs the backoff ladder (60s, then 300s,
// then 900s for every failure from the third on) so a broken endpoint is retried ever more
// slowly instead of on every check. The error text is truncated because it may be shown in a
// panel with a small budget, and a huge stack trace would crowd out everything else.
function recordFailure(state, options) {
	const opts = options !== null && typeof options === "object" ? options : {};
	const cfg = resolveSettings(opts.settings);
	const now = num(opts.now);
	const next = copyState(state);
	const failures = next.failures + 1;
	const step = Math.min(Math.max(Math.floor(failures - 1), 0), cfg.backoffS.length - 1);
	next.failures = failures;
	next.lastTryAt = now;
	next.lastError = String(opts.error).slice(0, 300);
	next.nextTryAt = now + cfg.backoffS[step];
	return next;
}

// Records a successful fold and clears the failure ladder. Anti re-fold: when the context did
// not drop by at least minDropRatio, folding again right away would likely buy nothing again,
// so a floor is set a little above the new size and decide waits until the conversation grows
// past it. When the after-size is unknown (0 or missing) no floor can be justified, so none is set.
function recordSuccess(state, options) {
	const opts = options !== null && typeof options === "object" ? options : {};
	const cfg = resolveSettings(opts.settings);
	const now = num(opts.now);
	const usedBefore = num(opts.usedBefore);
	const usedAfter = num(opts.usedAfter);
	const next = copyState(state);
	next.failures = 0;
	next.lastError = "";
	next.nextTryAt = 0;
	next.lastOkAt = now;
	next.lastTryAt = now;
	next.compactions = next.compactions + 1;
	if (usedAfter > 0 && usedAfter >= usedBefore * cfg.minDropRatio) {
		next.refoldFloor = usedAfter + cfg.refoldGrowth;
	} else {
		next.refoldFloor = 0;
	}
	return next;
}

// Suggest starting a fresh conversation when folding keeps failing (three failures in a row) on a
// chat that is still over the threshold, or when a fold barely shrank a context that is now near
// the window limit: folding again is unlikely to rescue it, so a fresh session is the honest
// suggestion instead of another fold. Without a threshold the failure rule stands on its own.
function shouldSuggestFresh(state, options) {
	const opts = options !== null && typeof options === "object" ? options : {};
	const source = state !== null && typeof state === "object" ? state : {};
	const limit = num(opts.limit);
	const used = num(opts.used);
	const cutAt = num(opts.threshold);
	if (num(source.failures) >= 3 && (cutAt <= 0 || used >= cutAt)) {
		return true;
	}
	return num(source.refoldFloor) > 0 && limit > 0 && used >= 0.9 * limit;
}

module.exports = {
	DEFAULTS: DEFAULTS,
	threshold: threshold,
	initialState: initialState,
	decide: decide,
	recordFailure: recordFailure,
	recordSuccess: recordSuccess,
	shouldSuggestFresh: shouldSuggestFresh,
};
