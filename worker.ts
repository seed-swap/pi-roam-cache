// Puts the cache observer on each session's worker, and lets people stop Pi's keep-warm refreshes there.

// Needs our fork of Pi Roam: stopping a session's cache warming. Upstream has no such module, so this facet fails to build there.
import "@earendil-works/pi-roam/v1/janbam-fork";
import { BACKGROUND_CONTEXT, contribute, defineFacet, until } from "@earendil-works/pi-roam/v1";
import { ModelProvider, type PromptCache } from "@earendil-works/pi-roam/v1/providers";
import { admitBySessionAccess, WorkerRuntime } from "@earendil-works/pi-roam/v1/worker";
import { SessionHarness, thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { WarmingControl } from "@earendil-works/pi-roam/v1/worker/providers";
import { CacheObserver } from "./cache-observer.ts";
import { SessionCache, SessionWarming } from "./contract.ts";
import { cachePlugin } from "./plugin.ts";

/** The worker's observer, for the stop to report through: its reports keep their order. */
const Observer = cachePlugin.registry<CacheObserver, CacheObserver | undefined>("observer", { version: 1 });

export default defineFacet((host) => {
	host.serve(Observer, { compose: (table) => table[0]?.value });
	host.serve(
		SessionWarming,
		(_params, _principal, _admitted, self) => {
			const control = self.registry(WarmingControl);
			const observer = self.registry(Observer);
			return {
				stopIdle: async (ctx) => {
					// A worker just started may still be loading its parts: the call waits as long as its caller does.
					const warming = (await until(control, (now) => now !== undefined, ctx))!;
					const reports = (await until(observer, (now) => now !== undefined, ctx))!;
					// Stop first, then say so: the page must never call a cache unheld that is still being refreshed.
					warming.stopIdle();
					await reports.stopped();
					return null;
				},
			};
		},
		{ admit: admitBySessionAccess(SessionWarming) },
	);
	contribute(host, cachePlugin.id("observer"), (self) => {
		const { session } = self.registry(WorkerRuntime).value;
		const server = self.get(SessionCache, { session });
		const harness = self.registry(SessionHarness);
		/** The settings of each model provider the agents hold, read when a request asks. */
		let settings = new Map<string, () => PromptCache>();
		const observer = new CacheObserver({
			harness: () => (harness.value?.closing === false ? harness.value.durable : undefined),
			settings: (provider) => settings.get(provider)?.(),
			send: (report) => server.report(report, BACKGROUND_CONTEXT),
		});
		self.open(
			async () => observer,
			() => observer.close(),
		);
		self.contribute(Observer, observer);
		thingHarness(self, ModelProvider, (providers) => {
			settings = new Map(providers.map(({ thing, ref }) => [thing, () => ref.promptCache.value]));
			return { hooks: observer.hooks };
		});
	});
});
