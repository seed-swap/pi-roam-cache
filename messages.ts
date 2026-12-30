// The texts people read, in English and German.

import { cachePlugin } from "./plugin.ts";

/** Dollars, with enough digits that a cheap refresh isn't shown as nothing. */
const money = (value: number) => (value > 0 && value < 0.01 ? "<$0.01" : `$${value.toFixed(2)}`);
/** Tokens in thousands. */
const thousands = (tokens: number) => `${Math.round(tokens / 1000)}K`;
/** A span in minutes, or hours and minutes. */
const span = (minutes: number) =>
	minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h${minutes % 60 === 0 ? "" : ` ${minutes % 60}m`}`;

export const messages = cachePlugin.messages({
	en: {
		notPresent: "You are not present in this session.",
		title: "Prompt cache",
		held: (minutes: number) => `Warming on, ${span(minutes)}`,
		warm: (minutes: number) => `Warming off, cold in ${span(minutes)}`,
		cold: "Cache cold",
		unknown: (minutes: number) => `Cached ${span(minutes)} ago`,
		missed: (cost: number) => `Miss ${money(cost)}`,
		compactTime: span,
		compactAge: (minutes: number) => `${span(minutes)} ago`,
		compactCost: money,
		heldDetail: (time: string) => `Warming is on: Pi keeps the cache until about ${time}, unless you write first.`,
		warmDetail: (time: string) => `Warming is off: the cache expires at ${time}.`,
		coldDetail: (time: string) => `Expired at ${time}.`,
		unknownDetail: "Pi knows no cache lifetime for this model, so it can't say whether the cache is still warm.",
		stop: "Stop warming",
		stopHint: "For this session, until something makes the agent work again.",
		next: (tokens: number, cost: number) =>
			`Your next message writes about ${thousands(tokens)} tokens again, about ${money(cost)} extra.`,
		refreshes: (count: number, cost: number) =>
			`Refreshed ${count === 1 ? "once" : `${count} times`} since the last request, ${money(cost)}.`,
		missTitle: (time: string) => `Cache miss at ${time}`,
		missExpired: (minutes: number) => `The cache had expired after a ${span(minutes)} break.`,
		missBroken: "The cache was still alive, so the start of the request must have changed (tools, instructions).",
		missRefresh: "A keep-warm refresh found nothing in the cache and wrote it again.",
		missUnknown: (minutes: number) => `The last request was ${span(minutes)} earlier.`,
		missCost: (tokens: number, cost: number) => `${thousands(tokens)} tokens lost, ${money(cost)} extra.`,
		listPrice: "Costs are at list price.",
	},
	de: {
		notPresent: "Du bist in dieser Sitzung nicht anwesend.",
		title: "Prompt-Cache",
		held: (minutes: number) => `Wird warm gehalten, ${span(minutes)}`,
		warm: (minutes: number) => `Wird nicht warm gehalten, kalt in ${span(minutes)}`,
		cold: "Cache kalt",
		unknown: (minutes: number) => `Cache vor ${span(minutes)}`,
		missed: (cost: number) => `Verfehlt ${money(cost)}`,
		compactTime: span,
		compactAge: (minutes: number) => `vor ${span(minutes)}`,
		compactCost: money,
		heldDetail: (time: string) =>
			`Warmhalten ist an: Pi hält den Cache bis etwa ${time}, falls du nicht vorher schreibst.`,
		warmDetail: (time: string) => `Warmhalten ist aus: Der Cache läuft um ${time} ab.`,
		coldDetail: (time: string) => `Um ${time} abgelaufen.`,
		unknownDetail:
			"Pi kennt für dieses Modell keine Cache-Lebensdauer und kann nicht sagen, ob der Cache noch warm ist.",
		stop: "Nicht mehr warm halten",
		stopHint: "Für diese Sitzung, bis der Agent wieder etwas zu tun bekommt.",
		next: (tokens: number, cost: number) =>
			`Deine nächste Nachricht schreibt etwa ${thousands(tokens)} Tokens neu, rund ${money(cost)} extra.`,
		refreshes: (count: number, cost: number) =>
			`Seit der letzten Anfrage ${count === 1 ? "einmal" : `${count}-mal`} aufgefrischt, ${money(cost)}.`,
		missTitle: (time: string) => `Cache verfehlt um ${time}`,
		missExpired: (minutes: number) => `Der Cache war nach ${span(minutes)} Pause abgelaufen.`,
		missBroken:
			"Der Cache lebte noch, also muss sich der Anfang der Anfrage geändert haben (Werkzeuge, Anweisungen).",
		missRefresh: "Eine Auffrischung fand nichts im Cache und schrieb ihn neu.",
		missUnknown: (minutes: number) => `Die letzte Anfrage war ${span(minutes)} früher.`,
		missCost: (tokens: number, cost: number) => `${thousands(tokens)} Tokens verloren, ${money(cost)} extra.`,
		listPrice: "Kosten zum Listenpreis.",
	},
});
