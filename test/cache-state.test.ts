// The rules: what a report changes, what counts as a miss, and what the state means at a moment.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { EpochMs } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Api, Model } from "@earendil-works/pi-roam/v1/worker";
import { advance, type ConversationReport, unheld, viewOf } from "../cache-state.ts";
import type { CacheState } from "../contract.ts";
import { holdPlan } from "../hold-plan.ts";

const MIN = 60_000;
const conversation = "1" as ConversationKey;
const at = (minutes: number) => (1_000_000_000 + minutes * MIN) as EpochMs;

/** An answer at `minute` that read `read` of a prompt of `prompt` tokens. */
const answer = (minute: number, prompt: number, read: number, more: object = {}): ConversationReport => ({
	kind: "answered",
	conversation,
	model: "p/opus",
	at: at(minute),
	promptTokens: prompt,
	cacheRead: read,
	cacheWrite: prompt - read,
	ttlMs: 5 * MIN,
	rewriteCost: 1,
	heldRunning: null,
	heldIdle: null,
	...more,
});
const sent = (minute: number): ConversationReport => ({ kind: "sent", conversation, at: at(minute) });
const ended: ConversationReport = { kind: "ended", conversation };
const refreshed = (minute: number, hit = true): ConversationReport => ({
	kind: "refreshed",
	conversation,
	at: at(minute),
	hit,
	cost: 0.04,
});
const after = (...reports: ConversationReport[]) =>
	reports.reduce<CacheState | undefined>((state, report) => advance(state, report), undefined)!;

describe("a miss", () => {
	it("is none on the first request, nor while the prefix is read back", () => {
		assert.equal(after(answer(0, 100_000, 0)).miss, null);
		assert.equal(after(answer(0, 100_000, 0), answer(1, 101_000, 100_000)).miss, null);
	});

	it("tells an expired entry from a broken prefix, and prices only what was lost", () => {
		const expired = after(answer(0, 100_000, 0), ended, sent(9), answer(9, 101_000, 20_000)).miss;
		assert.deepEqual(expired, { reason: "expired", at: at(9), gapMs: 9 * MIN, tokens: 80_000, cost: 0.8 });
		assert.equal(after(answer(0, 100_000, 0), answer(2, 101_000, 0)).miss?.reason, "broken");
	});

	it("counts the lifetime from the last refresh, not from the request", () => {
		assert.equal(after(answer(0, 100_000, 0), refreshed(4.5), answer(9, 101_000, 0)).miss?.reason, "broken");
	});

	it("claims no reason where the lifetime is unknown", () => {
		const state = after(answer(0, 100_000, 0, { ttlMs: null }), answer(60, 101_000, 0, { ttlMs: null }));
		assert.equal(state.miss?.reason, "unknown");
	});

	it("is none after a model switch, a handoff, a compaction, or where the provider never cached", () => {
		assert.equal(after(answer(0, 100_000, 0), answer(1, 101_000, 0, { model: "p/sonnet" })).miss, null);
		assert.equal(after(answer(0, 100_000, 0), answer(1, 20_000, 0)).miss, null);
		assert.equal(after(answer(0, 100_000, 0), { kind: "compacted", conversation }, answer(1, 120_000, 0)).miss, null);
		const never = { cacheWrite: 0 };
		assert.equal(after(answer(0, 100_000, 0, never), answer(1, 101_000, 0, never)).miss, null);
	});

	it("stays for the run it happened in and goes when the next one starts", () => {
		const missed = after(answer(0, 100_000, 0), ended, sent(9), answer(9, 101_000, 0), sent(9.1));
		assert.equal(missed.miss?.reason, "expired");
		const sameRun = advance(missed, answer(9.2, 102_000, 101_000))!;
		assert.equal(sameRun.miss?.reason, "expired");
		assert.equal(advance(advance(sameRun, ended), sent(10))!.miss, null);
	});

	it("is said of a refresh that found nothing", () => {
		assert.equal(after(answer(0, 100_000, 0), ended, refreshed(4.5, false)).miss?.reason, "refresh");
	});
});

describe("the view", () => {
	const idle = after(answer(0, 100_000, 0, { heldIdle: at(32) }), ended);

	it("is held until the plan's end, warm without a plan, cold past the entry's end", () => {
		assert.deepEqual(viewOf(idle, at(1)), { kind: "held", until: at(32) });
		assert.deepEqual(viewOf(after(answer(0, 100_000, 0), ended), at(1)), { kind: "warm", until: at(5) });
		assert.deepEqual(viewOf(after(answer(0, 100_000, 0), ended), at(6)), { kind: "cold", since: at(5) });
	});

	it("turns cold when a planned refresh didn't come, and lives on when it did", () => {
		assert.equal(viewOf(idle, at(5.1))?.kind, "cold");
		assert.equal(viewOf(advance(idle, refreshed(4.5))!, at(5.1))?.kind, "held");
	});

	it("is only warm once nobody holds it, and held again after the next answer; at work it stays held", () => {
		const held = { heldRunning: at(64), heldIdle: at(32) };
		const working = after(answer(0, 100_000, 0, held));
		assert.equal(viewOf(unheld(working), at(1))?.kind, "held");
		const stopped = unheld(advance(working, ended)!);
		assert.equal(viewOf(stopped, at(1))?.kind, "warm");
		const again = [sent(2), answer(2, 101_000, 100_000, held), ended].reduce(
			(state, report) => advance(state, report)!,
			stopped,
		);
		assert.equal(viewOf(again, at(3))?.kind, "held");
	});

	it("is not held after a request that got no answer: Pi stopped refreshing for it", () => {
		const held = after(answer(0, 100_000, 0, { heldRunning: at(64), heldIdle: at(32) }), ended);
		assert.equal(viewOf(held, at(1))?.kind, "held");
		const failed = [sent(1), ended].reduce((state, report) => advance(state, report)!, held);
		assert.equal(viewOf(failed, at(2))?.kind, "warm");
	});

	it("does not turn cold during a long answer whose request was sent in time", () => {
		assert.equal(viewOf(advance(idle, sent(4))!, at(12))?.kind, "warm");
		assert.equal(viewOf(advance(idle, sent(8))!, at(12))?.kind, "cold");
	});

	it("says only the age without a known lifetime, and nothing without caching", () => {
		assert.equal(viewOf(after(answer(0, 100_000, 0, { ttlMs: null })), at(9))?.kind, "unknown");
		assert.equal(viewOf(after(answer(0, 100_000, 0, { cacheWrite: 0 })), at(1)), undefined);
	});
});

describe("the plan", () => {
	const opus = {
		id: "opus",
		provider: "p",
		api: "anthropic-messages",
		reasoning: true,
		cost: { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
		promptCache: { short: 300, long: 3600 },
		compat: { forceAdaptiveThinking: true },
	} as unknown as Model<Api>;
	const input = {
		model: opus,
		settings: { retention: "short", warm: true } as const,
		reasoning: "low" as const,
		promptTokens: 200_000,
		at: at(0),
		topLevel: true,
	};

	it("follows Pi's rule: six refreshes in the idle half hour, so 32 minutes", () => {
		const plan = holdPlan(input);
		assert.equal(plan.heldIdle, at(32));
		assert.equal(plan.ttlMs, 5 * MIN);
		assert.ok(Math.abs(plan.rewriteCost - 0.96) < 1e-9);
	});

	it("holds nothing with the switch off, idle subagents, small idle prompts, or requests that can't be replayed", () => {
		assert.equal(holdPlan({ ...input, settings: { retention: "short", warm: false } }).heldRunning, null);
		assert.equal(holdPlan({ ...input, topLevel: false }).heldIdle, null);
		const small = holdPlan({ ...input, promptTokens: 60_000 });
		assert.equal(small.heldIdle, null);
		assert.notEqual(small.heldRunning, null);
		const budget = { ...opus, compat: {} } as Model<Api>;
		assert.equal(holdPlan({ ...input, model: budget }).heldRunning, null);
	});

	it("knows no lifetime for a model without one", () => {
		const { promptCache: _none, ...bare } = opus;
		const plan = holdPlan({ ...input, model: bare as Model<Api> });
		assert.deepEqual([plan.ttlMs, plan.heldIdle], [null, null]);
	});
});
