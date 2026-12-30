// The status bar's cache chip: warm, held warm or cold, with a miss beside it. Tapping it explains both, since a tablet
// has no hover, and stops the refreshes of a session that is finished.

import { Button } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	HistoryIcon,
	Popover,
	useAction,
	useHeld,
	useMessages,
	usePopup,
	WarningIcon,
} from "@earendil-works/pi-roam/v1/web";
import type { StatusBarContext } from "janbam-status-bar/web";
import { useEffect, useState } from "react";
import styles from "./cache.module.css";
import { type CacheView, viewOf } from "./cache-state.ts";
import { type CacheMiss, type CacheState, SessionCache, SessionWarming } from "./contract.ts";
import { FlameIcon, FlameOffIcon, SnowflakeIcon } from "./icons.tsx";
import { messages } from "./messages.ts";

const READ = ["conversations"] as const;
/** The refreshes are only stopped, never read. */
const NO_READ = [] as const;
/** Each state's icon: on, off and cold must differ at a glance on a small screen, also without color. */
const ICONS = { held: FlameIcon, warm: FlameOffIcon, cold: SnowflakeIcon, unknown: HistoryIcon } as const;
/** The chip counts minutes, so this keeps it honest to within a few seconds. */
const TICK_MS = 5_000;
const MINUTE_MS = 60_000;

/** The chip for the conversation the page shows; nothing until its first request was seen. */
export function CacheItem({ session, conversation }: StatusBarContext) {
	const hold = useHeld(SessionCache, { session }, READ);
	const now = useNow();
	if (hold.kind !== "ready") return null;
	const state = hold.held.data.conversations.rows.find((row) => row.conversation === conversation);
	const view = state === undefined ? undefined : viewOf(state, now);
	return state === undefined || view === undefined ? null : (
		<CacheChip now={now} session={session} state={state} view={view} />
	);
}

function CacheChip({
	session,
	state,
	view,
	now,
}: {
	readonly session: SessionId;
	readonly state: CacheState;
	readonly view: CacheView;
	readonly now: number;
}) {
	const { t } = useTexts();
	const popup = usePopup();
	// Keep the meaning of the cache and miss icons available without taking up room on the bar.
	const age = cacheMinutes(view, now);
	const status = view.kind === "cold" ? t("cold") : t(view.kind, age);
	const Icon = ICONS[view.kind];
	const name = state.miss === null ? status : `${status} · ${t("missed", state.miss.cost)}`;
	return (
		<Popover.Root popup={popup}>
			<Popover.Trigger
				aria-label={name}
				className={styles.chip}
				data-cache={view.kind}
				data-cache-miss={state.miss?.reason}
				title={name}
			>
				<span aria-hidden="true" className={styles.state}>
					<Icon />
				</span>
				{view.kind === "cold" ? null : (
					<span aria-hidden="true">{view.kind === "unknown" ? t("compactAge", age) : t("compactTime", age)}</span>
				)}
				{state.miss === null ? null : (
					<span aria-hidden="true" className={styles.miss}>
						<WarningIcon />
						{t("compactCost", state.miss.cost)}
					</span>
				)}
			</Popover.Trigger>
			<Popover.Portal>
				<Popover.Positioner align="end" side="top" sideOffset={4}>
					<Popover.Popup className={styles.detail} data-cache-detail="">
						<Popover.Title>{t("title")}</Popover.Title>
						<p>{detail(t, view)}</p>
						{/* Only an idle cache can be let go: at work, the next answer would keep it warm again. */}
						{view.kind === "held" && !state.running ? <StopWarming session={session} /> : null}
						{view.kind === "cold" ? <p>{t("next", state.promptTokens, state.rewriteCost)}</p> : null}
						{state.refreshes > 0 ? <p>{t("refreshes", state.refreshes, state.refreshCost)}</p> : null}
						{state.miss === null ? null : <Miss miss={state.miss} />}
						<p className={styles.note}>{t("listPrice")}</p>
					</Popover.Popup>
				</Popover.Positioner>
			</Popover.Portal>
		</Popover.Root>
	);
}

/** Lets the session's caches expire; nothing for someone who may not stop its agent. */
function StopWarming({ session }: { readonly session: SessionId }) {
	const { t } = useTexts();
	// Held only while this shows: the refreshes keep the session's worker up then, so asking it wakes nothing.
	const hold = useHeld(SessionWarming, { session }, NO_READ);
	const action = useAction();
	if (hold.kind === "failed") return <ErrorLine text={hold.error} />;
	const warming = hold.kind === "ready" ? hold.held.can.stop : undefined;
	if (warming === undefined) return null;
	return (
		<div className={styles.stop}>
			<Button
				density="compact"
				hierarchy="secondary"
				onClick={() => void action.run((ctx) => warming.stopIdle(ctx))}
				pending={action.pending}
			>
				{t("stop")}
			</Button>
			<p className={styles.note}>{t("stopHint")}</p>
			<ErrorLine text={action.error} />
		</div>
	);
}

/** What was lost, and why. */
function Miss({ miss }: { readonly miss: CacheMiss }) {
	const { t } = useTexts();
	const gap = Math.round(miss.gapMs / MINUTE_MS);
	const why = {
		expired: () => t("missExpired", gap),
		broken: () => t("missBroken"),
		refresh: () => t("missRefresh"),
		unknown: () => t("missUnknown", gap),
	}[miss.reason]();
	return (
		<>
			<h3 className={styles.heading}>{t("missTitle", clock(miss.at))}</h3>
			<p>{why}</p>
			<p>{t("missCost", miss.tokens, miss.cost)}</p>
		</>
	);
}

/** This plugin's texts, in the reader's language. */
function useTexts() {
	return useMessages(messages);
}

/** Time left is rounded up; time since the cache was written is rounded down. */
function cacheMinutes(view: CacheView, now: number): number {
	switch (view.kind) {
		case "held":
		case "warm":
			return Math.max(1, Math.ceil((view.until - now) / MINUTE_MS));
		case "cold":
			return 0;
		case "unknown":
			return Math.max(0, Math.floor((now - view.cachedAt) / MINUTE_MS));
	}
}

/** The translator of this plugin's texts. */
type Translate = ReturnType<typeof useTexts>["t"];

/** The first line of the explanation. */
function detail(t: Translate, view: CacheView): string {
	switch (view.kind) {
		case "held":
			return t("heldDetail", clock(view.until));
		case "warm":
			return t("warmDetail", clock(view.until));
		case "cold":
			return t("coldDetail", clock(view.since));
		case "unknown":
			return t("unknownDetail");
	}
}

/** `at` as the reader's clock shows it. */
function clock(at: number): string {
	return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** The time now, renewed every few seconds. */
function useNow(): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), TICK_MS);
		return () => clearInterval(timer);
	}, []);
	return now;
}
