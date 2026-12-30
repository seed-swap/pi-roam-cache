// Until when Roam's built-in warming will keep an entry alive. The numbers are pi-ai's own, the same the warmer asks.

import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { PromptCache } from "@earendil-works/pi-roam/v1/providers";
import {
	type Api,
	CACHE_WARMING_MAX_AGE_MS,
	CACHE_WARMING_MAX_IDLE_AGE_MS,
	calculateCost,
	evaluateCacheWarming,
	getCacheWarmingDelayMs,
	getPromptCacheTtlMs,
	isCacheWarmingReplayable,
	type Model,
	type SimpleStreamOptions,
	type Usage,
} from "@earendil-works/pi-roam/v1/worker";

/** What decides whether a request's entry is kept warm. */
export type HoldInput = {
	readonly model: Model<Api>;
	readonly settings: PromptCache;
	readonly reasoning: SimpleStreamOptions["reasoning"];
	readonly promptTokens: number;
	/** When the request was sent. */
	readonly at: number;
	/** Whether a person answers the conversation: a subagent's is not warmed once its run ended. */
	readonly topLevel: boolean;
};

/** The entry's lifetime, what losing it costs, and until when it is kept alive in each phase (`null`: it isn't). */
export function holdPlan({ model, settings, reasoning, promptTokens, at, topLevel }: HoldInput) {
	const options = { cacheRetention: settings.retention, ...(reasoning === undefined ? {} : { reasoning }) };
	const ttlMs = getPromptCacheTtlMs(model, options) ?? null;
	const delayMs = ttlMs === null ? undefined : getCacheWarmingDelayMs(ttlMs);
	const pays = (phase: "streaming" | "idle") => evaluateCacheWarming(model, promptTokens, phase).action === "warm";
	/** The end of the entry the last refresh within `limit` renews. */
	const end = (limit: number): EpochMs | null => {
		if (ttlMs === null || delayMs === undefined || limit < delayMs) return null;
		return (at + Math.floor(limit / delayMs) * delayMs + ttlMs) as EpochMs;
	};
	// The warmer starts only where a refresh pays while the run goes on, and judges again once the run ended.
	const starts = settings.warm && isCacheWarmingReplayable(model, options) && pays("streaming");
	return {
		ttlMs,
		rewriteCost: rewriteCost(model, promptTokens, settings.retention === "long"),
		heldRunning: starts ? end(CACHE_WARMING_MAX_AGE_MS) : null,
		heldIdle: starts && topLevel && pays("idle") ? end(CACHE_WARMING_MAX_IDLE_AGE_MS) : null,
	};
}

/** What writing `tokens` to the cache again costs beyond reading them from it, in dollars at list price. */
function rewriteCost(model: Model<Api>, tokens: number, long: boolean): number {
	const price = (part: Partial<Usage>) =>
		calculateCost(model, {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
			...part,
		}).total;
	// Models without a write price take the lost tokens as plain input.
	const write =
		model.cost.cacheWrite > 0 ? { cacheWrite: tokens, ...(long ? { cacheWrite1h: tokens } : {}) } : { input: tokens };
	return Math.max(0, price(write) - price({ cacheRead: tokens }));
}
