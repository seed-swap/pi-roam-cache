// Watches a session's requests on its worker and reports what each did to its conversation's prompt cache.
//
// Requests come through Durable's hooks. Roam's keep-warm refreshes go around those hooks and announce themselves
// nowhere, but they are booked: the conversation's usage grows by a cache read and at most one output token while its
// transcript doesn't. That is how a refresh is recognised here.
//
// Nothing in here may disturb a run: hooks only read, reports are sent without being waited for, and a failure is
// logged and dropped. The next report sets the state right again.

import { BACKGROUND_CONTEXT, type Context, type EpochMs, epochNow, reportError } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { DEFAULT_PROMPT_CACHE, type PromptCache } from "@earendil-works/pi-roam/v1/providers";
import {
	type AssistantMessage,
	CompactionTask,
	type ConversationId,
	type ConversationView,
	type Extension,
	GenerationTask,
	type Harness,
	type HookApi,
	hook,
	UsageDoc,
	type UsageState,
} from "@earendil-works/pi-roam/v1/worker";
import { topLevel } from "@earendil-works/pi-roam/v1/worker/harness";
import type { CacheReport } from "./contract.ts";
import { holdPlan } from "./hold-plan.ts";

/** Roam caps a refresh at one output token; a summary or an answer has more. */
const REFRESH_MAX_OUTPUT = 1;

/** What the observer needs of its worker. */
export type ObserverHost = {
	/** The session's open harness (`undefined`: none, or closing). */
	harness(): Harness | undefined;
	/** The prompt cache settings of model provider `provider`, or `undefined` where the agents don't hold it. */
	settings(provider: string): PromptCache | undefined;
	send(report: CacheReport): Promise<unknown>;
};

/** A conversation whose spend is followed. */
type Followed = { newest: number | undefined; spent: Spent; detach: () => void };

/** The counters a refresh moves. */
type Spent = { readonly read: number; readonly write: number; readonly output: number; readonly cost: number };

/** See the file's head. */
export class CacheObserver {
	readonly #host: ObserverHost;
	readonly #followed = new Map<ConversationId, Followed>();
	/** Reports go out one after another, so the server applies them in the order they happened. */
	#sending: Promise<unknown> = Promise.resolve();
	#closed = false;
	/** One array for as long as the observer lives: a new one would make the harness install it again. */
	readonly hooks: Extension["hooks"];

	constructor(host: ObserverHost) {
		this.#host = host;
		this.hooks = [
			hook(GenerationTask, {
				beforeRequest: (_request, api) => {
					this.#send({ kind: "sent", conversation: conversationKey(api.conversationId), at: epochNow() });
					return undefined;
				},
				afterResponse: async (message, api, context) => {
					try {
						await this.#answered(message, api, context);
					} catch (error) {
						reportError("cache: reading a response's cache use", error, BACKGROUND_CONTEXT);
					}
				},
				onRunEnd: (_end, api) => {
					this.#send({ kind: "ended", conversation: conversationKey(api.conversationId) });
				},
			}),
			hook(CompactionTask, {
				beforeCompact: (_compaction, api) => {
					this.#send({ kind: "compacted", conversation: conversationKey(api.conversationId) });
					return undefined;
				},
			}),
		];
	}

	/**
	 * Reports that the session's idle conversations are no longer kept warm, after everything seen before. Unlike the
	 * other reports somebody waits for this one, so its failure is theirs to see.
	 */
	stopped(): Promise<unknown> {
		const sent = this.#sending.then(() => this.#host.send({ kind: "stopped" }));
		this.#sending = sent.catch(() => {});
		return sent;
	}

	/** Stops following every conversation (a reload, the worker's stop). */
	close(): void {
		this.#closed = true;
		for (const { detach } of this.#followed.values()) detach();
		this.#followed.clear();
	}

	/** Reports what `message` read and wrote, and what becomes of its entry. */
	async #answered(message: AssistantMessage, api: HookApi, context: Context): Promise<void> {
		const { input, cacheRead, cacheWrite } = message.usage;
		const promptTokens = input + cacheRead + cacheWrite;
		// A failed request says nothing about the cache.
		if (message.stopReason === "error" || message.stopReason === "aborted" || promptTokens === 0) return;
		const harness = this.#host.harness();
		const { model: ref, thinkingLevel } = await api.agent(context);
		const model = ref === undefined ? undefined : api.models.getModel(ref.provider, ref.modelId);
		if (harness === undefined || model === undefined) return;
		const { conversationId } = api;
		const plan = holdPlan({
			model,
			settings: this.#host.settings(model.provider) ?? { ...DEFAULT_PROMPT_CACHE, warm: false },
			reasoning: thinkingLevel === "off" ? undefined : thinkingLevel,
			promptTokens,
			at: message.timestamp,
			topLevel: await topLevel({ commit: harness.commit.bind(harness), conversationId }, context),
		});
		this.#send({
			kind: "answered",
			conversation: conversationKey(conversationId),
			model: `${model.provider}/${model.id}`,
			at: message.timestamp as EpochMs,
			promptTokens,
			cacheRead,
			cacheWrite,
			...plan,
		});
		this.#follow(harness, conversationId);
	}

	/** Follows `id`'s spend from now on, to see its refreshes. */
	#follow(harness: Harness, id: ConversationId): void {
		if (this.#closed || this.#followed.has(id)) return;
		let gone = false;
		let stop: (() => void) | undefined;
		const followed: Followed = {
			newest: undefined,
			spent: { read: 0, write: 0, output: 0, cost: 0 },
			detach: () => {
				gone = true;
				stop?.();
			},
		};
		this.#followed.set(id, followed);
		let begun = false;
		const see = (view: ConversationView) => {
			if (begun) this.#compare(id, followed, view);
			begun = true;
			followed.newest = view.entries.at(-1)?.id;
			followed.spent = spentIn(view);
		};
		const forget = () => {
			if (this.#followed.get(id) === followed) this.#followed.delete(id);
		};
		harness
			.observeConversation(
				id,
				{ advance: (call) => void (call.kind === "value" && !gone && see(call.value)), end: forget },
				BACKGROUND_CONTEXT,
				// Only the newest entry's id is read.
				{ min: 1, max: 2 },
			)
			.then(
				(observation) => {
					if (gone) return observation.detach();
					stop = observation.detach;
					if (!begun) see(observation.value);
				},
				(error: unknown) => {
					forget();
					// A closing harness refuses its reads: expected, no failure.
					if (this.#host.harness() === harness)
						reportError("cache: following a conversation's spend", error, BACKGROUND_CONTEXT);
				},
			);
	}

	/** Reports a refresh when `view` spent like one since `last` (the file's head says how it is told). */
	#compare(id: ConversationId, last: Followed, view: ConversationView): void {
		if (view.entries.at(-1)?.id !== last.newest) return;
		const now = spentIn(view);
		const read = now.read - last.spent.read;
		const write = now.write - last.spent.write;
		if (read + write <= 0 || now.output - last.spent.output > REFRESH_MAX_OUTPUT) return;
		this.#send({
			kind: "refreshed",
			conversation: conversationKey(id),
			at: epochNow(),
			hit: read > 0,
			cost: now.cost - last.spent.cost,
		});
	}

	#send(report: CacheReport): void {
		if (this.#closed) return;
		this.#sending = this.#sending
			.then(() => (this.#closed ? undefined : this.#host.send(report)))
			.catch((error: unknown) => {
				if (!this.#closed) reportError("cache: reporting to the server", error, BACKGROUND_CONTEXT);
			});
	}
}

/** What the conversation's models used in all. */
function spentIn(view: ConversationView): Spent {
	// The view's documents are JSON by kind; this one's shape is Durable's.
	const usage = view.docs[UsageDoc.definition.kind] as unknown as Readonly<UsageState> | undefined;
	const sum = { read: 0, write: 0, output: 0, cost: 0 };
	for (const model of Object.values(usage?.models ?? {})) {
		sum.read += model.cacheRead;
		sum.write += model.cacheWrite;
		sum.output += model.output;
		sum.cost += model.cost.total;
	}
	return sum;
}
