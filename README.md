# Undervisited Radar — Rank the Next Roblox Breakout

A small offline forecaster for the make.fun competition
[Undervisited Radar: Rank the Next Roblox Breakout](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4).

## What it does

Given one snapshot of Roblox game records (a JSON object with a `games`
array, each game carrying total visits, favorites, average session length,
days since release, and 14 daily visit counts), the program writes a ranked
list of at most 10 game ids: the games under 25,000 total visits it expects
to pass 100,000 visits within the 30 days after the snapshot, likeliest
first. When the week looks like a no-breakout week it outputs an empty list.

## How it ranks

- **Spike cleaning:** each day's visits are capped at 3x the median of the
  game's nonzero days, so one viral day cannot fake a trend.
- **Fade checks:** a young launch (4 or fewer days of history) whose most
  recent day already fell is skipped, and so is a game whose last day sits
  below half its recent peak — a spike that already burst.
- **Sustained growth:** a log-linear slope over the 14 daily counts,
  clamped to [-0.05, 0.30]. Games with fewer than 3 days of history are
  skipped — a 2-point slope is noise.
- **30-day projection:** exponential growth for about 10 days, then flat;
  games plausibly reaching 70,000 visits are kept as candidates.
- **Staying power:** favorites share and average session length weight the
  score, plus a growth bonus of (1 + 8 * slope). The projection margin
  saturates at 100,000 visits, so a game far past the bar does not
  dominate one just past it.
- **Platform drift gate:** the whole platform's daily-visit drift sets the
  list length — weak drift means an empty list, middling drift 3 picks,
  stronger drift 8, strongest 10. A short confident list is never padded
  with weak guesses.

## How to run it locally

Requires Node.js 22 or later. The program reads the snapshot from
`/input/<id>.in` (or `$MAKEFUN_INPUT_DIR`) and writes its answer to
`/output/<id>.out` (or `$MAKEFUN_OUTPUT_DIR`):

```sh
mkdir -p /tmp/in /tmp/out
cp snapshot.in /tmp/in/p01.in
MAKEFUN_INPUT_DIR=/tmp/in MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
cat /tmp/out/p01.out
```

It is fully deterministic and offline: no network, no randomness, and two
runs on the same input write byte-identical output.
