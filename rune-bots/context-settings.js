// Context settings the user can change in the panel, stored as prefs.context in the "prefs" store.
// Long bot sessions resend the whole transcript on every turn, so these settings bound when compaction
// happens (compactAt, idleCompact), how a prompt is deferred (deferPrompt) and how much of a teammate's
// reply is taken in (teamReplyMax). Stored values can be missing or corrupt, so every read goes through
// normalize() and every write through set(), which re-normalizes the candidate the same way.

const DEFAULTS = { compactAt: 200000, idleCompact: true, deferPrompt: true, teamReplyMax: 4000 };
const COMPACT_AT_OPTIONS = [100000, 150000, 200000, 300000, "model"];

const COMPACT_AT_MIN = 50000;
const COMPACT_AT_MAX = 2000000;
const TEAM_REPLY_MAX_MIN = 500;
const TEAM_REPLY_MAX_MAX = 20000;

// A Set, so lookalike keys such as "constructor" or "__proto__" are not mistaken for settings
// through Object.prototype, and set() can reject them before anything is assigned.
const KNOWN_KEYS = new Set(Object.keys(DEFAULTS));

function normalizeCompactAt(value) {
	if (value === "model") {
		return "model";
	}
	// A numeric threshold keeps its intent even when sloppy: a fraction is rounded and a value past
	// either end is clipped to the range, instead of silently resetting a usable choice to the default.
	// NaN has no intent to keep, and non-numbers (numeric strings included) never came from a validated
	// save, so both fall back. Infinity is simply past the top end and clips to the maximum like any
	// other out-of-range number.
	if (typeof value !== "number" || Number.isNaN(value)) {
		return DEFAULTS.compactAt;
	}
	return Math.min(COMPACT_AT_MAX, Math.max(COMPACT_AT_MIN, Math.round(value)));
}

function normalizeTeamReplyMax(value) {
	// Unlike compactAt this falls back instead of clamping: quietly turning 499 into 500 or 99999 into
	// 20000 would invent a boundary value the user never chose, so anything that is not already an
	// in-range integer (decimals included) reads as the default. Number.isInteger also rejects NaN,
	// Infinity and non-numbers in one check.
	return Number.isInteger(value) && value >= TEAM_REPLY_MAX_MIN && value <= TEAM_REPLY_MAX_MAX
		? value
		: DEFAULTS.teamReplyMax;
}

// A complete settings object built from whatever was stored. A missing or non-object raw (and an array,
// which has no named settings) is the same as no settings at all, so the defaults win. The input is
// only read; the result is always a fresh object holding exactly the four known keys.
function normalize(raw) {
	const source = raw !== null && typeof raw === "object" ? raw : {};
	return {
		compactAt: normalizeCompactAt(source.compactAt),
		idleCompact: typeof source.idleCompact === "boolean" ? source.idleCompact : DEFAULTS.idleCompact,
		deferPrompt: typeof source.deferPrompt === "boolean" ? source.deferPrompt : DEFAULTS.deferPrompt,
		teamReplyMax: normalizeTeamReplyMax(source.teamReplyMax),
	};
}

// A normalized copy of `raw` with one key changed. Unknown keys are ignored (the normalized raw is
// returned as it stands); a known key's new value goes through the same validation as a loaded value,
// so set() can never produce a settings object that normalize() would reject. The allowlist check runs
// before the computed assignment, so a key like "__proto__" cannot pollute anything.
function set(raw, key, value) {
	if (!KNOWN_KEYS.has(key)) {
		return normalize(raw);
	}
	const candidate = { ...normalize(raw), [key]: value };
	return normalize(candidate);
}

// The label of one compactAt option for the panel select. "model" lets the host pick the threshold,
// so it has its own string; a number is shown in k-tokens and the locale string owns the wording.
// k is passed as text because that is what the select round-trips through (see fromSelect).
function optionLabel(value, t) {
	if (value === "model") {
		return t("context.compactAt.model");
	}
	return t("context.compactAt.tokens", { k: String(value / 1000) });
}

// The option a <select> text stands for, or undefined when no option is written that way. The
// comparison is exact — "200k", padded or leading-zero text does not match — so only the text this
// plugin itself put in the select can be read back.
function fromSelect(text) {
	return COMPACT_AT_OPTIONS.find((option) => String(option) === text);
}

module.exports = { DEFAULTS, COMPACT_AT_OPTIONS, normalize, set, optionLabel, fromSelect };
