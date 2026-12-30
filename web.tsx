// Puts the cache chip into the status bar.

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { statusBarItem } from "janbam-status-bar/web";
import { CacheItem } from "./cache-item.tsx";
import { messages } from "./messages.ts";
import { cachePlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	// Before the quota gauges (order 20).
	statusBarItem(self, { slot: "end", part: cachePlugin.id("chip"), order: 10, component: CacheItem });
	self.contribute(Translations, messages.translations);
});
