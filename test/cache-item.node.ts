// A session's worker reports cache events on the case server; no real inference requests are made.

import { BACKGROUND_CONTEXT as context, type SessionId } from "@earendil-works/pi-roam/v1";
import { caseServer } from "@earendil-works/pi-roam/v1/testing";
import { type CacheReport, SessionCache } from "../contract.ts";

/** Records the events in order as the session's own worker. */
export async function reportCache(session: SessionId, events: readonly CacheReport[]): Promise<void> {
	await caseServer().host.root(
		async (ctx) => {
			const cache = await ctx.get(SessionCache, { session });
			for (const event of events) await cache.report(event, ctx);
		},
		context,
		{ principal: { kind: "worker", session } },
	);
}
