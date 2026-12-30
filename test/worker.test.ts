// The whole way on a real session harness: a request's cache use reaches the page's list, a refresh is recognised by how
// Roam books it, and only the session's own worker may report.

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	type EpochMs,
	epochNow,
	type SessionId,
	sessionOf,
	until,
} from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	owner,
	TEST_MODEL_PROVIDER,
	type TestHarness,
	type TestServer,
	testHarness,
	testServer,
	thingsStore,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, ROOT_CONVERSATION_ID, recordUsage, type Usage } from "@earendil-works/pi-roam/v1/worker";
import { type CacheReport, type CacheState, SessionCache, SessionWarming } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const STATUS_BAR = fileURLToPath(new URL("../../status-bar/", import.meta.url));

let t: TestServer;
let h: TestHarness;

before(async () => {
	t = await testServer({ plugins: [ROOT, STATUS_BAR, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
after(async () => {
	try {
		await h?.close(context);
	} finally {
		await t?.close(context);
	}
});

/** The main conversation's state as the machine's owner reads it, once `wanted` holds. */
const state = async (what: string, wanted: (state: CacheState) => boolean): Promise<CacheState> => {
	const client = await t.client(await owner(t, context), context);
	return client.root(async (ctx) => {
		const { conversations } = await ctx.get(SessionCache, { session: h.session });
		const { rows } = await until(conversations, (list) => list.rows.some(wanted), within(what, ctx));
		return rows.find(wanted)!;
	}, context);
};

/** Books `usage` as Roam's warmer does: in the conversation's usage, with no entry. */
const book = async (usage: Partial<Usage>) => {
	const { durable } = await h.harness(context);
	const whole = {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.05 },
		...usage,
	};
	await durable.commit((tx) => recordUsage(tx, ROOT_CONVERSATION_ID, "models", "p/m", whole), context);
};

describe("a session's cache", () => {
	it("follows a request, its run's end and the refreshes after it", async () => {
		h.respond([fauxAssistantMessage("Hello.")]);
		assert.equal((await h.ask("Hi", context)).status, "done");
		const idle = await state("the ended run", (s) => !s.running);
		assert.ok(idle.promptTokens > 0);
		assert.equal(idle.sentAt, null);
		assert.equal(idle.refreshes, 0);

		await book({ cacheRead: 90_000, output: 1 });
		const warmed = await state("the refresh", (s) => s.refreshes === 1);
		assert.ok(warmed.cachedAt >= idle.cachedAt);
		assert.equal(warmed.refreshCost, 0.05);

		// A summary's spend comes without an entry too, but with a real answer: no refresh. The next one shows it was
		// passed over.
		await book({ cacheRead: 90_000, output: 700 });
		await book({ cacheWrite: 90_000, output: 1 });
		const missed = await state("the refresh that missed", (s) => s.miss !== null);
		assert.equal(missed.refreshes, 2);
		assert.equal(missed.miss?.reason, "refresh");
		assert.deepEqual([...t.errors, ...h.errors], []);
	});

	it("lets a person stop the refreshes: every idle conversation of this session loses its forecast, no other session's", async () => {
		/** An idle, held conversation, as the worker of `session` reports it. */
		const held = async (session: SessionId, conversation: ConversationKey) => {
			const at = epochNow();
			const until = (at + 32 * 60_000) as EpochMs;
			const answered: CacheReport = {
				kind: "answered",
				conversation,
				model: "p/m",
				at,
				promptTokens: 200_000,
				cacheRead: 200_000,
				cacheWrite: 0,
				ttlMs: 300_000,
				rewriteCost: 1,
				heldRunning: until,
				heldIdle: until,
			};
			await t.host.root(
				async (ctx) => {
					const cache = await ctx.get(SessionCache, { session });
					for (const report of [answered, { kind: "ended", conversation } as const])
						await cache.report(report, ctx);
				},
				context,
				{ principal: { kind: "worker", session } },
			);
		};
		const by = await owner(t, context);
		const store = await thingsStore(t.host, context);
		const elsewhere = sessionOf(
			await store.makeWorkspace(
				{
					kind: SessionWorkspace.name,
					workspace: store.pi,
					name: "Elsewhere",
					input: {},
					by: { kind: "person", person: by.person },
				},
				context,
			),
		);
		await held(h.session, "101" as ConversationKey);
		await held(h.session, "102" as ConversationKey);
		await held(elsewhere, "101" as ConversationKey);

		const client = await t.client(by, context);
		await client.root(async (ctx) => {
			const warming = await ctx.get(SessionWarming, { session: h.session });
			await warming.stopIdle!(ctx);
		}, context);

		/** Whether each conversation of `session` made above is still forecast to be held. */
		const forecasts = async (session: SessionId) =>
			t.host.root(
				async (ctx) => {
					const { conversations } = await ctx.get(SessionCache, { session });
					const { rows } = await until(conversations, (list) => list.rows.length > 0, within("its states", ctx));
					return rows
						.filter(({ conversation }) => ["101", "102"].includes(conversation))
						.map(({ heldIdle }) => heldIdle !== null);
				},
				context,
				{ principal: { kind: "worker", session } },
			);
		assert.deepEqual(await forecasts(h.session), [false, false]);
		assert.deepEqual(await forecasts(elsewhere), [true]);
		assert.deepEqual([...t.errors, ...h.errors], []);
	});

	it("takes no report from a person", async () => {
		const client = await t.client(await owner(t, context), context);
		await assert.rejects(
			client.root(async (ctx) => {
				const cache = await ctx.get(SessionCache, { session: h.session });
				await cache.report({ kind: "ended", conversation: (await state("any", () => true)).conversation }, ctx);
			}, context),
			/only the session's own worker/,
		);
	});
});
