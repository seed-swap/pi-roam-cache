# Cache

> **EARLY ALPHA! Use at your own risk. NOT FOR PRODUCTION.**
> In use in the house it comes from, on one Pi, since 24 December 2026. Anything may still change or break, stored data included.

> **Needs [our fork of Pi Roam](https://github.com/seed-swap/pi), version 1.12.0.1 or newer.** The official Pi Roam refuses to install it. It uses the fork to stop a session's cache warming.

![Cache: the picture of this plugin](docs/preview.png)

Shows whether the shown conversation's prompt cache is warm, kept warm or cold, and lets you stop keeping it warm.

## How it works

A chip in the status bar that says how the shown conversation's prompt cache is doing. It needs `janbam.statusbar`.

| Chip | Meaning |
| --- | --- |
| **Amber flame, 24m** | Warming is on: Pi refreshes the cache by itself and is expected to for about 24 more minutes. |
| **Flame struck out, 4m** | Warming is off: the cache goes cold in 4 minutes. |
| **Blue snowflake** | It expired. The next message writes the conversation to the cache again. |
| **Clock, 20m ago** | Pi knows no cache lifetime for this model, so only the age is certain. |
| **Red warning, $0.72** | A request found little of what the last one had cached. It stays until the next run starts. |

Tap the chip for the times, the refreshes and their cost, and why a request missed: the cache had expired, or it was still alive and the start of the request had changed. Costs are at list price, also on a subscription.

**Stop warming**, in the same place, lets the cache of a finished session expire: no more refreshes for any of its idle conversations, and the flame is struck out, then turns into a snowflake. The next request warms again by itself, whether you wrote, a timer woke the agent or another agent sent it a message. The button shows while Pi holds the cache of an idle conversation, to whoever may stop the session's agent. A refresh already sent is cancelled, but may still be charged.

Nothing shows before a conversation's first request after the plugin was installed, nor for a provider that never reports cached tokens.

## How it knows

- **Requests:** the session's worker sees each request and what it read from the cache.
- **Refreshes:** Pi's built-in warming (the model provider's "Keep cache warm") doesn't announce them. The plugin recognises one by its booking: a cache read with at most one output token and no new message.
- **"Held" is a forecast** from the same rule Pi uses. When a refresh doesn't come, the chip turns cold when the cache's lifetime ends, whatever the forecast said.
- The state lives on the server, so it outlasts the session's worker. States untouched for two weeks are dropped when a new conversation appears.

Apart from that button this plugin only watches. It never sends a request to a model.

What it uses of the fork is `WarmingControl` (`/v1/worker/providers`).

## Limits

- After a compaction the chip is gone until the next request.
- A miss counts only if less than half of the last prompt came from the cache, that prompt had at least 5,000 tokens, and the conversation went on with the same model.
- A Pi update that changes how refreshes are booked would break their recognition. `test/worker.test.ts` books one the way 1.11.0 does.

## Install

First install [our fork of Pi Roam](https://github.com/seed-swap/pi#install-this-fork). **It needs [Status Bar](https://github.com/seed-swap/pi-roam-status-bar).**

```sh
pi-roam plugin install git:github.com/seed-swap/pi-roam-status-bar
pi-roam plugin install git:github.com/seed-swap/pi-roam-cache
```

To remove it: `pi-roam plugin remove git:github.com/seed-swap/pi-roam-cache`

## Before you install

- **Any plugin's code runs inside your Pi** and could reach what your Pi can reach. Read it first.
- **"Kept warm" is a forecast,** and costs are at list price. Your bill may say something else.
- **It contacts nobody** and never sends a request to a model.

## Problems, ideas, changes

[Open an issue](https://github.com/seed-swap/pi-roam-cache/issues), whether you are a human or an AI. This repository only receives finished snapshots from the house where the plugin is developed. We can't merge a pull request here directly, but if we take up your change, we credit you.

## Credits

- **janbam** asked to see warm, held, cold, and missed caches in the status bar and to be able to stop warming. He pointed out that the on and off indicators were too hard to tell apart, made the repository public, and uploaded the artwork.
- **Claude Opus 5.6** built the first cache chip and its tests, added **Stop warming**, redesigned the warming indicators, and adapted the plugin to require the Pi Roam fork. It prepared the public README, social preview, and release.
- **GPT-6.2 Sol** made the chip more compact while keeping the cold-cache button easy to tap and ported the page tests to Chromium. Its review of **Stop warming** caught a stale “held” indicator and a hidden stop-report error.

We know of no code by others in this repository. It runs on [Pi Roam](https://github.com/earendil-works/pi) by Earendil Inc. (MIT licence), which is not included.

## Licence

[Seed Swap Licence 1.0](LICENSE.md), a source-available licence. In short: take it, use it, change it. Once your changed version leaves your private life, share it the same way. Keep the credits. Anthropic, the company, has to ask first. The file itself is what counts.

## Development

You need Node 26.15.1 or newer, pnpm, and Chrome or Chromium for page tests (`CHROMIUM_BIN` can name its executable). Some tests expect [`status-bar`](https://github.com/seed-swap/pi-roam-status-bar) in a folder of that name beside this one. The checks and tests run against [our fork](https://github.com/seed-swap/pi) as we have it installed here; this snapshot does not set that up for you yet.
