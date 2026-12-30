// The rules of a conversation's cache state: what each report changes, and what the state means at a moment.
// Pure, so the server applies them in one transaction and the page reads them against its own clock.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { CacheMiss, CacheReport, CacheState } from "./contract.ts";

/** Below this share of the last prompt read back from the cache, a request counts as a miss. */
const MISS_SHARE = 0.5;
/** Smaller prompts are not worth a warning, and providers don't cache the smallest at all. */
const MISS_MIN_TOKENS = 5_000;
/** A prompt this much shorter than the last one was rewritten on purpose (a handoff, an edit): no miss. */
const SAME_CONTEXT_SHARE = 0.98;

/** A report about one conversation. */
export type ConversationReport = Exclude<CacheReport, { readonly kind: "stopped" }>;

/** The state once nobody keeps the entry warm any more. A conversation at work is still kept warm by its run. */
export function unheld(state: CacheState): CacheState {
	return state.running ? state : { ...state, heldIdle: null };
}

/** The state after `report`; `undefined`: nothing is known of the conversation's cache (any more). */
export function advance(state: CacheState | undefined, report: ConversationReport): CacheState | undefined {
	switch (report.kind) {
		case "sent":
			// A miss stays readable for the run it happened in, and goes when the next run starts.
			// Pi stops refreshing for the request, and only an answer starts it again: one that fails leaves nothing held.
			return (
				state && {
					...state,
					running: true,
					sentAt: report.at,
					heldIdle: null,
					miss: state.running ? state.miss : null,
				}
			);
		case "answered":
			return answered(state, report);
		case "refreshed":
			return state && refreshed(state, report);
		case "ended":
			return state && { ...state, running: false, sentAt: null };
		case "compacted":
			return undefined;
	}
}

/** The state a request's answer leaves: a fresh entry, and a miss when the one before it was lost. */
function answered(
	state: CacheState | undefined,
	report: Extract<CacheReport, { readonly kind: "answered" }>,
): CacheState {
	const { conversation, model, at, promptTokens, ttlMs, rewriteCost, heldRunning, heldIdle } = report;
	const sameModel = state?.model === model;
	return {
		conversation,
		model,
		seen: report.cacheRead + report.cacheWrite > 0 || (sameModel && state.seen),
		requestAt: at,
		cachedAt: at,
		ttlMs,
		promptTokens,
		rewriteCost,
		running: true,
		sentAt: null,
		heldRunning,
		heldIdle,
		refreshes: 0,
		refreshCost: 0,
		miss: (sameModel ? missed(state, report) : undefined) ?? state?.miss ?? null,
	};
}

/** The miss `report` shows against the entry `last` left, if it is one. */
function missed(
	last: CacheState,
	{ at, promptTokens, cacheRead }: Extract<CacheReport, { readonly kind: "answered" }>,
): CacheMiss | undefined {
	// Only a prompt that goes on from the last one could have read it back.
	if (!last.seen || last.promptTokens < MISS_MIN_TOKENS) return undefined;
	if (promptTokens < last.promptTokens * SAME_CONTEXT_SHARE) return undefined;
	if (cacheRead >= last.promptTokens * MISS_SHARE) return undefined;
	const tokens = last.promptTokens - cacheRead;
	const gapMs = Math.max(0, at - last.cachedAt);
	return {
		reason: last.ttlMs === null ? "unknown" : gapMs < last.ttlMs ? "broken" : "expired",
		at,
		gapMs,
		tokens,
		cost: last.rewriteCost * (tokens / last.promptTokens),
	};
}

/** The state a keep-warm refresh leaves: a renewed entry, and a miss when there was none to renew. */
function refreshed(
	state: CacheState,
	{ at, hit, cost }: Extract<CacheReport, { readonly kind: "refreshed" }>,
): CacheState {
	const miss: CacheMiss = {
		reason: "refresh",
		at,
		gapMs: Math.max(0, at - state.cachedAt),
		tokens: state.promptTokens,
		cost,
	};
	return {
		...state,
		cachedAt: at,
		refreshes: state.refreshes + 1,
		refreshCost: state.refreshCost + cost,
		miss: hit ? state.miss : miss,
	};
}

/** What a state means now. `unknown`: the model has no known lifetime, so only the entry's age can be said. */
export type CacheView =
	| { readonly kind: "held" | "warm"; readonly until: EpochMs }
	| { readonly kind: "cold"; readonly since: EpochMs }
	| { readonly kind: "unknown"; readonly cachedAt: EpochMs };

/** What `state` means at `now`; `undefined` where the provider never reported any caching. */
export function viewOf(state: CacheState, now: number): CacheView | undefined {
	if (!state.seen) return undefined;
	if (state.ttlMs === null) return { kind: "unknown", cachedAt: state.cachedAt };
	const ends = (state.cachedAt + state.ttlMs) as EpochMs;
	// A request under way renewed the entry if it was sent in time, however long the answer takes.
	const at = state.sentAt ?? now;
	if (at >= ends) return { kind: "cold", since: ends };
	// The rule's plan is a prediction: a refresh that doesn't come lets `ends` pass, and the state turns cold above.
	const held = state.running ? state.heldRunning : state.heldIdle;
	return held !== null && held > ends ? { kind: "held", until: held } : { kind: "warm", until: ends };
}
