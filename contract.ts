// What the worker reports about a conversation's prompt cache, and what the page reads. Data only.

import {
	bool,
	EpochMs,
	int,
	listOf,
	lit,
	method,
	nullable,
	num,
	obj,
	oneOf,
	Server,
	Session,
	SessionId,
	type Static,
	str,
	union,
} from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { cachePlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/**
 * Why a request read little of what the one before it left in the cache: `expired` (its lifetime had passed),
 * `broken` (it was still alive, so the start of the request changed), `refresh` (a keep-warm refresh found nothing)
 * or `unknown` (the model's lifetime isn't known).
 */
export const MissReason = oneOf("expired", "broken", "refresh", "unknown");
/** Why a request missed the cache (see `MissReason`). */
export type MissReason = Static<typeof MissReason>;

/** The last miss: `cost` is what rewriting the lost `tokens` cost beyond reading them, in dollars at list price. */
export const CacheMiss = obj({ reason: MissReason, at: EpochMs, gapMs: int(), tokens: int(), cost: num() });
/** The last miss (see `CacheMiss`). */
export type CacheMiss = Static<typeof CacheMiss>;

/** One conversation's prompt cache, as its last request and the refreshes since left it. */
export const CacheState = obj({
	conversation: ConversationKey,
	/** The model as `<model provider>/<model>`: another one has another cache. */
	model: str({ max: 400 }),
	/** Whether the provider ever reported cached tokens here. Without that, nothing can be said. */
	seen: bool(),
	requestAt: EpochMs,
	/** When the entry was last written or read, by the request or a refresh: its lifetime counts from here. */
	cachedAt: EpochMs,
	/** The entry's lifetime, or `null` where Pi knows none for the model. */
	ttlMs: nullable(int()),
	promptTokens: int(),
	/** What losing the whole entry would cost, in dollars at list price. */
	rewriteCost: num(),
	/** Whether a run is going on, and since when its current request is under way. */
	running: bool(),
	sentAt: nullable(EpochMs),
	/** Until when Pi's keep-warm rule would keep the entry alive while the run goes on, and once it ended. */
	heldRunning: nullable(EpochMs),
	heldIdle: nullable(EpochMs),
	refreshes: int(),
	refreshCost: num(),
	miss: nullable(CacheMiss),
});
/** One conversation's prompt cache (see `CacheState`). */
export type CacheState = Static<typeof CacheState>;

/** What the session's worker saw happen to a conversation's cache. */
export const CacheReport = union([
	obj({ kind: lit("sent"), conversation: ConversationKey, at: EpochMs }),
	obj({
		kind: lit("answered"),
		conversation: ConversationKey,
		model: str({ max: 400 }),
		at: EpochMs,
		promptTokens: int(),
		cacheRead: int(),
		cacheWrite: int(),
		ttlMs: nullable(int()),
		rewriteCost: num(),
		heldRunning: nullable(EpochMs),
		heldIdle: nullable(EpochMs),
	}),
	obj({ kind: lit("refreshed"), conversation: ConversationKey, at: EpochMs, hit: bool(), cost: num() }),
	obj({ kind: lit("ended"), conversation: ConversationKey }),
	/** The conversation is being compacted: its old entry is of no use to the next request. */
	obj({ kind: lit("compacted"), conversation: ConversationKey }),
	/** Somebody stopped keeping warm whatever the session has idle, in all its conversations. */
	obj({ kind: lit("stopped") }),
]);
/** What the session's worker saw happen to a conversation's cache (see `CacheReport`). */
export type CacheReport = Static<typeof CacheReport>;

/** The prompt caches of a session's conversations, for whoever is present there. Only its own worker reports. */
export const SessionCache = cachePlugin.remote("session", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: { conversations: listOf(CacheState) },
	methods: { report: method(CacheReport) },
});

/**
 * The keep-warm refreshes of a session, on its own worker, where they run. Whoever may stop its agent may stop them.
 * Nothing of it is stored: the next request, whoever caused it, starts them again.
 */
export const SessionWarming = cachePlugin.remote("warming", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: {},
	methods: { stopIdle: method() },
	// Named as the agent thing's own, so a person's rights there decide here too.
	ticks: { stop: { gives: ["stopIdle"] } },
});
