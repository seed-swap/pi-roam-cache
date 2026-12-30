// The cache chip in a browser: compact and accessible labels, the miss popover, and live cache reports.
// roam-test: plugins ../status-bar

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type EpochMs, sessionOf } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids } from "@earendil-works/pi-roam/v1/testing";
import { componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { within } from "@testing-library/dom";
import statusBarWeb from "../../status-bar/web.tsx";
import { CacheItem } from "../cache-item.tsx";
import type { CacheReport } from "../contract.ts";
import { reportCache } from "./cache-item.node.ts";

/** Milliseconds per minute. */
const MIN = 60_000;
/** The conversation the chip represents, not necessarily the one whose cache was reported. */
const conversation = ids.conversation("1");
/** A cache report timed away from the chip's rounding boundaries. */
const ago = (minutes: number) => (Date.now() - minutes * MIN) as EpochMs;

/** A cached request followed by the end of its run. */
function idle(minutes: number, more: Partial<Extract<CacheReport, { kind: "answered" }>> = {}): CacheReport[] {
	const answer = {
		kind: "answered",
		conversation,
		model: "p/opus",
		at: ago(minutes),
		promptTokens: 200_000,
		cacheRead: 200_000,
		cacheWrite: 0,
		ttlMs: 5 * MIN,
		rewriteCost: 0.96,
		heldRunning: null,
		heldIdle: null,
		...more,
	} as const;
	return [answer, { kind: "ended", conversation: answer.conversation }];
}

/** A chip for the current conversation in a real, idle session. */
async function show(events: readonly CacheReport[]) {
	const page = await componentPage({
		builtIns: ["things", "transcript", "mentions", "preferences"],
		facets: [{ name: "janbam.statusbar", facet: statusBarWeb }],
	});
	const workspace = await page.things.makeWorkspace({
		workspace: page.team,
		kind: SessionWorkspace.name,
		name: "Session",
		by: { kind: "person", person: page.person },
		input: {},
	});
	const session = sessionOf(workspace);
	await reportCache(session, events);
	page.render(<CacheItem conversation={conversation} location={null} session={session} />);
	return { page, report: (next: readonly CacheReport[]) => reportCache(session, next) };
}

/** The shorthand and its full accessible name must describe the same state. */
async function says(page: Awaited<ReturnType<typeof show>>["page"], text: string, label: string) {
	const chip = await page.screen.findByRole("button", { name: label });
	assert.equal(chip.textContent, text);
	return chip;
}

describe("the cache chip", () => {
	it("says held, warm, cold or only the age, following the state", async () => {
		const { page, report } = await show(idle(1.5, { heldIdle: ago(-23.5) }));
		await says(page, "24m", "Warming on, 24m");
		await report(idle(1.5));
		await says(page, "4m", "Warming off, cold in 4m");
		await report(idle(20));
		await says(page, "", "Cache cold");
		await report(idle(20.5, { ttlMs: null }));
		await says(page, "20m ago", "Cached 20m ago");
	});

	it("explains a miss and the price of coming back when tapped", async () => {
		const { page } = await show([...idle(62), ...idle(20, { cacheRead: 50_000, cacheWrite: 150_000 })]);
		const chip = await says(page, "$0.72", "Cache cold · Miss $0.72");
		await page.user.click(chip);
		const detail = within(await page.screen.findByRole("dialog"));
		for (const part of ["200K tokens again, about $0.96", "after a 42m break", "150K tokens lost, $0.72"])
			detail.getByText(part, { exact: false });
	});

	it("stops keeping an idle cache warm, and offers it only while there is something to stop", async () => {
		const held = { heldIdle: ago(-23.5), heldRunning: ago(-23.5) };
		const [working] = idle(1.5, held);
		const { page, report } = await show([working!]);
		await page.user.click(await says(page, "24m", "Warming on, 24m"));
		const detail = within(await page.screen.findByRole("dialog"));
		assert.ok(detail.queryByRole("button", { name: "Stop warming" }) === null, "nothing to stop while it works");
		await report([{ kind: "ended", conversation }]);
		await page.user.click(await detail.findByRole("button", { name: "Stop warming" }));
		await detail.findByText("Warming is off", { exact: false });
		assert.ok(detail.queryByRole("button", { name: "Stop warming" }) === null);
		// The bar behind the open popup says the same.
		assert.equal(document.querySelector("[data-cache]")?.getAttribute("aria-label"), "Warming off, cold in 4m");
	});

	it("shows nothing for a conversation it knows nothing about", async () => {
		const { page, report } = await show(idle(1.5, { conversation: ids.conversation("2") }));
		await page.loaded();
		assert.ok(document.querySelector("[data-cache]") === null);
		await report(idle(1.5));
		await says(page, "4m", "Warming off, cold in 4m");
	});
});
