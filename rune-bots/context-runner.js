// Background runner that decides and runs proactive context compactions for bot sessions.
// It replaces the loop that used to live in init.js (about lines 1426-1452), which compacted at a hard-coded
// 65% of a presumed 1M window, stamped the attempt time before calling /compact, and swallowed errors: on a host
// without the endpoint (404 on 1.13) it retried silently every 10 minutes forever, and with contextLimit 0 it
// never compacted at all. Here the runner holds no threshold or backoff numbers of its own: the policy module owns
// thresholds, idleness and backoff, the ledger owns the observed history, and this file only orchestrates the
// injected io once per call (init.js is expected to call it every 30 s). Policy and ledger are injected, never
// required, so tests drive this loop with doubles and init.js wires the real modules plus Chat.compact/Chat.contextOf.

/**
 * @typedef {Object} BotRecordLike
 * @property {string} [id]
 * @property {string} [botId]
 * @property {string} [sessionId]
 */

/**
 * @typedef {Object} ActivityEntry
 * @property {number} at - last time the session was seen busy or with a changed used value
 * @property {number} lastUsed - used tokens seen the last time this session was processed
 * @property {boolean} suggestFresh - shouldSuggestFresh value on the previous tick, used for edge detection
 */

/**
 * @typedef {Object} RunnerState
 * @property {Object<string, any>} policyBySession
 * @property {any} ledger
 * @property {Object<string, ActivityEntry|number>} lastActivity
 */

/**
 * @typedef {Object} RunnerIo
 * @property {any} bots
 * @property {(id: any) => any} getSession
 * @property {(session: any) => any} contextOf
 * @property {(sessionId: any) => Promise<string|undefined>} compact
 * @property {() => number} now
 * @property {any} settings
 * @property {any} policy
 * @property {any} ledger
 * @property {(evt: object) => void} onEvent
 */

// An accepted fold that never lands (the chat is left alone) is forgotten after this long, so it can be asked again.
const PENDING_MAX_S = 6 * 3600;

/** @param {any} value @returns {boolean} */
function isObject(value) {
	return typeof value === "object" && value !== null;
}

/** @param {any} value @returns {number|undefined} */
function finiteNumber(value) {
	return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/** @param {any} source @param {string[]} keys @returns {number|undefined} */
function firstNumber(source, keys) {
	if (!isObject(source)) {
		return undefined;
	}
	for (const key of keys) {
		const value = finiteNumber(source[key]);
		if (value !== undefined) {
			return value;
		}
	}
	return undefined;
}

/** @param {any} source @param {string[]} keys @returns {any} */
function firstPresent(source, keys) {
	if (!isObject(source)) {
		return undefined;
	}
	for (const key of keys) {
		const value = source[key];
		// 0 is a real token count, so presence is checked against null/undefined, never truthiness.
		if (value !== undefined && value !== null) {
			return value;
		}
	}
	return undefined;
}

/** @param {any} source @param {string[]} keys @param {number} fallback @returns {number} */
function pickedNumber(source, keys, fallback) {
	const value = firstNumber(source, keys);
	return value !== undefined ? value : fallback;
}

/** @param {any} error @returns {string} */
function errorText(error) {
	if (error instanceof Error) {
		return error.message !== "" ? error.message : String(error);
	}
	if (typeof error === "string") {
		return error;
	}
	if (isObject(error) && typeof error.message === "string" && error.message !== "") {
		return error.message;
	}
	if (error === undefined || error === null) {
		return "unknown error";
	}
	return String(error);
}

/**
 * Mirrors the busy definition init.js already uses for live sessions: an explicit busy flag, a "busy" status, or a
 * turn waiting on the user (waiting-permission / waiting-question), which that code also counts as busy. Folding a
 * session mid-turn would fight the turn that is still running.
 * @param {any} session @returns {boolean}
 */
function isBusySession(session) {
	if (!isObject(session)) {
		return false;
	}
	if (session.busy === true) {
		return true;
	}
	return session.status === "busy" || session.status === "waiting-permission" || session.status === "waiting-question";
}

/**
 * Normalizes one lastActivity entry. Entries written by this runner are objects, but a bare timestamp (number) is
 * also accepted so a caller can seed "last seen long ago" for a session never processed before.
 * @param {any} entry @returns {{present: boolean, at: number|undefined, lastUsed: number|undefined, suggestFresh: boolean}}
 */
function activityOf(entry) {
	let at = undefined;
	let lastUsed = undefined;
	let suggestFresh = false;
	let present = false;
	if (typeof entry === "number" && Number.isFinite(entry)) {
		present = true;
		at = entry;
	} else if (isObject(entry)) {
		present = true;
		at = firstNumber(entry, ["at", "lastActivity", "time", "timestamp", "when"]);
		lastUsed = firstNumber(entry, ["lastUsed", "used", "lastUsedTokens"]);
		suggestFresh = entry.suggestFresh === true || entry.suggestedFresh === true || entry.freshSuggested === true;
	}
	return { present, at, lastUsed, suggestFresh };
}

/** @param {any} pair @returns {[number, number]} */
function readPair(pair) {
	if (Array.isArray(pair)) {
		const used = finiteNumber(pair[0]);
		const limit = finiteNumber(pair[1]);
		return [used !== undefined ? used : 0, limit !== undefined ? limit : 0];
	}
	if (isObject(pair)) {
		const used = finiteNumber(pair.used);
		const limit = finiteNumber(pair.limit);
		return [used !== undefined ? used : 0, limit !== undefined ? limit : 0];
	}
	return [0, 0];
}

/**
 * The ledger contract for record() is { ledger, event }; markCompacted() most naturally returns the new ledger
 * directly. Accepting both shapes here keeps the runner from depending on an undocumented return detail.
 * @param {any} result @param {any} fallback @returns {{ledger: any, event: any}}
 */
function unwrapLedgerResult(result, fallback) {
	if (isObject(result) && ("ledger" in result || "event" in result)) {
		return { ledger: result.ledger !== undefined && result.ledger !== null ? result.ledger : fallback, event: result.event };
	}
	if (isObject(result)) {
		return { ledger: result, event: undefined };
	}
	return { ledger: fallback, event: undefined };
}

/** @param {any} event @returns {{from: any, to: any}|null} */
function hostCompactedValues(event) {
	if (event === "compacted") {
		return { from: undefined, to: undefined };
	}
	if (isObject(event) && (event.kind === "compacted" || event.type === "compacted" || event.event === "compacted")) {
		return {
			from: firstPresent(event, ["from", "usedBefore", "before", "previousUsed", "prevUsed"]),
			to: firstPresent(event, ["to", "usedAfter", "after", "currentUsed", "used"]),
		};
	}
	return null;
}

/** @param {any} io @param {object} evt */
function emit(io, evt) {
	if (!isObject(io) || typeof io.onEvent !== "function") {
		return;
	}
	try {
		io.onEvent(evt);
	} catch (e) {
		// A toast/panel listener must not kill the background loop for the remaining bots.
	}
}

/** @param {any} io @returns {any[]} */
function botsOf(io) {
	if (Array.isArray(io.bots)) {
		return io.bots;
	}
	if (io.bots instanceof Map) {
		return Array.from(io.bots.values());
	}
	if (isObject(io.bots)) {
		// init.js stores bots in an id-keyed map; accepting it here saves the caller an adapter step.
		return Object.values(io.bots);
	}
	return [];
}

/**
 * One pass over every bot session: observe, record, decide, and at most one compaction.
 * Pure with respect to st: the input state, its maps and the nested policy states are never mutated; a fresh
 * state object is returned. External effects happen only through io (compact/onEvent) and the injected
 * policy/ledger functions, which are themselves expected to be pure.
 * @param {RunnerIo} io @param {RunnerState} st @returns {Promise<RunnerState>}
 */
async function tick(io, st) {
	const base = isObject(st) ? st : {};
	const policyBySession = { ...(isObject(base.policyBySession) ? base.policyBySession : {}) };
	const lastActivity = { ...(isObject(base.lastActivity) ? base.lastActivity : {}) };
	let ledger = base.ledger !== undefined && base.ledger !== null ? base.ledger : {};
	if (!isObject(io)) {
		return { ...base, policyBySession, ledger, lastActivity };
	}
	let now = Math.floor(Date.now() / 1000);
	if (typeof io.now === "function") {
		try {
			const value = finiteNumber(io.now());
			if (value !== undefined) {
				now = value;
			}
		} catch (e) {
			// A broken clock source must not stop the loop; wall-clock seconds are the safe fallback.
		}
	}
	// Set before the costly request, not after: a failed attempt is still one expensive request this tick, so it
	// consumes the single-compaction budget exactly like a successful one.
	let compactAttempted = false;
	for (const bot of botsOf(io)) {
		if (!isObject(bot)) {
			continue;
		}
		const sessionId = bot.sessionId;
		if ((typeof sessionId !== "string" && typeof sessionId !== "number") || sessionId === "") {
			continue;
		}
		const botId = bot.id !== undefined && bot.id !== null ? bot.id : bot.botId;
		if (typeof io.getSession !== "function" || typeof io.contextOf !== "function") {
			continue;
		}
		let session;
		let used;
		let limit;
		try {
			session = await io.getSession(sessionId);
			if (session === undefined || session === null) {
				continue;
			}
			const pair = await io.contextOf(session);
			const read = readPair(pair);
			used = read[0];
			limit = read[1];
		} catch (e) {
			// One unreadable session (getSession/contextOf threw) skips this bot only, never the rest of the fleet.
			continue;
		}
		let hostEvent = null;
		if (isObject(io.ledger) && typeof io.ledger.record === "function") {
			try {
				const unwrapped = unwrapLedgerResult(io.ledger.record(ledger, sessionId, { used, limit, at: now }), ledger);
				ledger = unwrapped.ledger;
				hostEvent = hostCompactedValues(unwrapped.event);
			} catch (e) {
				// The ledger is history/audit; its failure must not block a needed compaction decision.
			}
		}
		const previousActivity = activityOf(lastActivity[sessionId]);
		const busy = isBusySession(session);
		// The host stamps when the session's last step ran (Rune: usageCreated). It survives reloads and covers turns
		// run from another window, so it is the activity clock whenever the host gives one. Without it, a changed
		// reading (or a first sight) counts as activity now, so a session's idleness is never assumed.
		let hostAt;
		if (typeof io.activityAt === "function") {
			try {
				hostAt = finiteNumber(io.activityAt(session));
			} catch (e) {
				hostAt = undefined;
			}
		}
		const changed = !previousActivity.present ? true : previousActivity.lastUsed !== undefined ? used !== previousActivity.lastUsed : false;
		let activityAt;
		if (busy) {
			activityAt = now;
		} else if (hostAt !== undefined && hostAt > 0) {
			activityAt = Math.min(now, hostAt);
		} else {
			activityAt = changed || previousActivity.at === undefined ? now : previousActivity.at;
		}
		const idleS = Math.max(0, now - activityAt);
		// Stored provisionally so lastUsed/the suggest latch survive even if decide() throws below.
		lastActivity[sessionId] = { at: activityAt, lastUsed: used, suggestFresh: previousActivity.suggestFresh };
		if (!isObject(io.policy) || typeof io.policy.decide !== "function") {
			continue;
		}
		let policyState = policyBySession[sessionId];
		if (policyState === undefined || policyState === null) {
			let created = {};
			try {
				if (typeof io.policy.initialState === "function") {
					const initial = io.policy.initialState();
					if (isObject(initial)) {
						created = initial;
					}
				}
			} catch (e) {
				created = {};
			}
			policyState = created;
			policyBySession[sessionId] = policyState;
		}

		// The host's /compact only queues the fold: it runs before the session's next model call. So an accepted request
		// is "pending" until the reading moves after a finished turn (or the ledger sees the drop), and only then is it
		// counted as a success with its real size after. Until it lands nothing else is asked for this session.
		const pend = isObject(policyState.pendingFold) ? policyState.pendingFold : null;
		if (pend !== null) {
			const before = finiteNumber(pend.usedBefore) ?? 0;
			const landed = hostEvent !== null || (!busy && used > 0 && used !== before);
			if (landed) {
				const { pendingFold, ...rest } = policyState;
				let nextState = rest;
				if (typeof io.policy.recordSuccess === "function") {
					try {
						const recorded = io.policy.recordSuccess(rest, { now, usedBefore: before, usedAfter: used });
						if (isObject(recorded)) {
							nextState = recorded;
						}
					} catch (e) {
						nextState = rest;
					}
				}
				policyState = nextState;
				policyBySession[sessionId] = nextState;
				// A drop the ledger already recorded is this fold; otherwise the ledger is told about it here.
				if (hostEvent === null && isObject(io.ledger) && typeof io.ledger.markCompacted === "function") {
					try {
						ledger = unwrapLedgerResult(io.ledger.markCompacted(ledger, sessionId, { at: now, usedAfter: used }), ledger).ledger;
					} catch (e) {
						// History only.
					}
				}
				emit(io, { kind: "compacted", botId, sessionId, usedBefore: before, usedAfter: used, reason: pend.reason });
			} else {
				if (now - (finiteNumber(pend.at) ?? now) > PENDING_MAX_S) {
					// Never landed (the session was left alone for hours): forget the request, so a later check may ask again.
					const { pendingFold, ...rest } = policyState;
					policyBySession[sessionId] = rest;
				}
				lastActivity[sessionId] = { at: activityAt, lastUsed: used, suggestFresh: false };
				continue;
			}
		} else if (hostEvent !== null) {
			// The host folded the session on its own: it is small now, so an old refold floor and a failure streak no
			// longer describe it.
			policyState = { ...policyState, refoldFloor: 0, failures: 0, lastError: "", nextTryAt: 0 };
			policyBySession[sessionId] = policyState;
			emit(io, { kind: "host-compacted", botId, sessionId, from: hostEvent.from, to: hostEvent.to });
		}

		let decision;
		try {
			decision = io.policy.decide({ used, limit, busy, idleS, now, state: policyState, settings: io.settings });
		} catch (e) {
			// A policy failure for one session skips that session this tick; the activity entry above is kept.
			continue;
		}
		const action = typeof decision === "string" ? decision : isObject(decision) ? decision.action : undefined;
		const reason = isObject(decision) ? decision.reason : undefined;
		const cutAt = isObject(decision) ? finiteNumber(decision.threshold) : undefined;
		let queued = false;
		if (action === "compact" && !compactAttempted) {
			compactAttempted = true;
			let error;
			try {
				const returned = typeof io.compact === "function" ? await io.compact(sessionId) : "compact is not available";
				error = returned ? errorText(returned) : undefined;
			} catch (e) {
				// A thrown compact counts as an ordinary failure: record it and let the tick finish normally.
				error = errorText(e);
			}
			if (error !== undefined) {
				const failuresBefore = pickedNumber(policyState, ["failures", "consecutiveFailures", "failureCount"], 0);
				let nextState = policyState;
				if (typeof io.policy.recordFailure === "function") {
					try {
						const recorded = io.policy.recordFailure(policyState, { now, error });
						if (isObject(recorded)) {
							nextState = recorded;
						}
					} catch (e) {
						nextState = policyState;
					}
				}
				policyState = nextState;
				policyBySession[sessionId] = nextState;
				const failures = pickedNumber(nextState, ["failures", "consecutiveFailures", "failureCount"], failuresBefore + 1);
				emit(io, { kind: "compact-failed", botId, sessionId, error, failures });
			} else {
				queued = true;
				policyState = { ...policyState, pendingFold: { at: now, usedBefore: used, reason } };
				policyBySession[sessionId] = policyState;
				emit(io, { kind: "compact-queued", botId, sessionId, usedBefore: used, reason });
			}
		}
		let suggestFresh = false;
		if (!queued && typeof io.policy.shouldSuggestFresh === "function") {
			try {
				suggestFresh = Boolean(io.policy.shouldSuggestFresh(policyState, { used, limit, threshold: cutAt }));
			} catch (e) {
				// Keep the previous latch value so a transient error neither spams nor forgets the suggestion.
				suggestFresh = previousActivity.suggestFresh;
			}
		}
		if (suggestFresh && !previousActivity.suggestFresh) {
			emit(io, { kind: "suggest-fresh", botId, sessionId });
		}
		lastActivity[sessionId] = { at: activityAt, lastUsed: used, suggestFresh };
	}
	return { ...base, policyBySession, ledger, lastActivity };
}

/**
 * Read-only view for the panel. Never creates or mutates state: a session with no stored policy state reads as the
 * zero state, and failures of the policy lookups fall back to those same zeroes instead of breaking a render.
 * @param {RunnerState} st @param {any} sessionId @param {any} policy @param {any} settings @param {number} used @param {number} limit
 * @returns {{threshold: number, failures: number, lastError: string|undefined, nextTryAt: number, lastOkAt: number, compactions: number, refold: boolean, suggestFresh: boolean}}
 */
function status(st, sessionId, policy, settings, used, limit) {
	const base = isObject(st) ? st : {};
	const bySession = isObject(base.policyBySession) ? base.policyBySession : {};
	const rawState = sessionId !== undefined && sessionId !== null ? bySession[sessionId] : undefined;
	const state = isObject(rawState) ? rawState : {};
	const usedNumber = finiteNumber(used);
	const limitNumber = finiteNumber(limit);
	const usedValue = usedNumber !== undefined ? usedNumber : 0;
	const limitValue = limitNumber !== undefined ? limitNumber : 0;
	let threshold = 0;
	if (isObject(policy) && typeof policy.threshold === "function") {
		try {
			const value = finiteNumber(policy.threshold(limitValue, settings));
			if (value !== undefined) {
				threshold = value;
			}
		} catch (e) {
			threshold = 0;
		}
	}
	const pending = isObject(state.pendingFold);
	let suggestFresh = false;
	if (pending) {
		// A queued fold has not had its chance yet: no "start fresh" advice before it lands.
		suggestFresh = false;
	} else if (isObject(policy) && typeof policy.shouldSuggestFresh === "function") {
		try {
			suggestFresh = Boolean(policy.shouldSuggestFresh(state, { used: usedValue, limit: limitValue, threshold }));
		} catch (e) {
			suggestFresh = state.suggestFresh === true;
		}
	} else {
		suggestFresh = state.suggestFresh === true || state.suggestedFresh === true;
	}
	let lastError = undefined;
	for (const key of ["lastError", "error", "lastFailureError"]) {
		const value = state[key];
		if (typeof value === "string" && value !== "") {
			lastError = value;
			break;
		}
		if (value instanceof Error) {
			lastError = errorText(value);
			break;
		}
	}
	// refold: a fold was accepted and the runner is holding off until it lands or the session grows past the floor.
	const floor = finiteNumber(state.refoldFloor);
	const refold = floor !== undefined && floor > 0;
	return {
		threshold,
		failures: pickedNumber(state, ["failures", "consecutiveFailures", "failureCount"], 0),
		lastError,
		nextTryAt: pickedNumber(state, ["nextTryAt", "nextRetryAt", "retryAt", "backoffUntil"], 0),
		lastOkAt: pickedNumber(state, ["lastOkAt", "lastSuccessAt", "lastCompactedAt", "lastOk"], 0),
		compactions: pickedNumber(state, ["compactions", "compactionCount", "compactCount", "successes"], 0),
		refold,
		pending,
		suggestFresh,
	};
}

module.exports = {
	tick,
	status,
};
