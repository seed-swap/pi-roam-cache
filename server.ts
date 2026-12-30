// Keeps each conversation's cache state on the server: a worker sleeps after a few idle minutes, and the misses worth
// showing happen exactly then, on the first request after it wakes.

import {
	type Admission,
	type AdmitSelf,
	allow,
	defineFacet,
	deny,
	epochNow,
	eq,
	forbidden,
	json,
	method,
	obj,
	type PiRoamPrincipal,
	queries,
	query,
	SessionId,
	str,
	type Watchable,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { callerOfPrincipal, givesTo } from "@earendil-works/pi-roam/v1/server";
import { advance, unheld } from "./cache-state.ts";
import { CacheReport, CacheState, SessionCache } from "./contract.ts";
import { messages } from "./messages.ts";
import { cachePlugin } from "./plugin.ts";

/** A state untouched for this long says nothing any more. */
const KEEP_MS = 14 * 86_400_000;

/** One conversation's state, whole: it is always read and written together. */
const StateTable = cachePlugin.table("states", {
	version: 1,
	columns: { session: SessionId, conversation: str<ConversationKey>(), state: json(CacheState, { version: 1 }) },
	key: ["session", "conversation"],
});

/** Every session's states, and the one way to change them. */
const CacheStore = cachePlugin.local("store", {
	version: 1,
	params: {},
	members: {
		states: queries(CacheState, { ofSession: obj({ session: SessionId }) }),
		record: method(obj({ session: SessionId, report: CacheReport })),
	},
});

const PRESENT: Admission<Record<string, never>> = allow({});
const NOT_HERE: Admission<never> = deny("cache: not present in this session", messages.message("notPresent"));

export default defineFacet((host) => {
	host.serve(CacheStore, (_params, self) => {
		const states = self.table(StateTable);
		return {
			states: self.queries(
				states,
				{ map: (row) => row.state, reads: ["state"] },
				{
					ofSession: ({ session }: { readonly session: SessionId }) =>
						query(StateTable).where((row) => eq(row.session, session)),
				},
			),
			record: ({ session, report }, ctx) =>
				self.tx(async (tx) => {
					// Warming was stopped for the session, so every conversation of it loses its forecast, not only the shown one.
					if (report.kind === "stopped") {
						for await (const { conversation, state } of tx.rows(
							states,
							query(StateTable).where((row) => eq(row.session, session)),
						))
							tx.put(states, { session, conversation, state: unheld(state) });
						return null;
					}
					const key = { session, conversation: report.conversation };
					const row = await tx.get(states, key);
					const next = advance(row?.state, report);
					if (next === undefined) {
						if (row !== undefined) tx.delete(states, key);
						return null;
					}
					// A new conversation is a rare enough moment to drop what nobody touched for weeks.
					if (row === undefined) {
						const before = epochNow() - KEEP_MS;
						for await (const old of tx.rows(states, query(StateTable))) {
							if (old.state.cachedAt < before)
								tx.delete(states, { session: old.session, conversation: old.conversation });
						}
					}
					tx.put(states, { ...key, state: next });
					return null;
				}, ctx),
		};
	});

	host.serve(
		SessionCache,
		({ session }, principal, _admitted, self) => {
			const store = self.get(CacheStore, {});
			return {
				conversations: self.list("conversations", [[store.states.ofSession, { session }]]).value,
				report: async (report, ctx) => {
					// People and other sessions' agents read; only this session's worker saw the requests.
					if (principal.kind !== "worker" || principal.session !== session)
						throw forbidden("cache: only the session's own worker reports");
					return store.record({ session, report }, ctx);
				},
			};
		},
		{ admit: admitPresent },
	);
});

/** Admits whoever is present in `session`. */
function admitPresent(
	{ session }: { readonly session: SessionId },
	principal: PiRoamPrincipal,
	self: AdmitSelf,
): Watchable<Admission<Record<string, never>>> {
	const answers = givesTo(self, session, callerOfPrincipal(principal));
	return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? PRESENT : NOT_HERE));
}
