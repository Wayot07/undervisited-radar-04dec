# Undervisited Radar — Next Roblox Breakout Forecaster

Entry for the make.fun bounty "Undervisited Radar: Rank the Next Roblox
Breakout" ($500 USDC):
https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4

## What it does

`main.ts` reads one snapshot of Roblox game records from `/input/<id>.in`
and writes `{"ranked": [...]}` — at most 10 game ids, likeliest first — to
`/output/<id>.out`. Only games under 25,000 total visits are eligible. A
game breaks out when its visits pass 100,000 within the 30 days after the
snapshot.

## How it ranks

1. **Spike cleaning** — each game's daily visits are capped at 3x the median
   of its nonzero days, so a single viral day cannot fake a trend.
2. **Sustained growth** — a log-linear slope over the 14 daily counts,
   clamped to [-0.05, 0.30].
3. **Projection** — daily visits are projected 30 days out: exponential
   growth at the fitted slope for 10 days, then flat at the reached level.
   Games with fewer than 3 days of history are skipped: a 2-point slope is
   noise, and such launches break out only ~6% of the time.
4. **Staying power** — the projection is weighted by favorites share
   (`favorites`/`visits`) and average session length, then multiplied by a
   growth bonus `(1 + 8 * slope)`.
5. **Week kind** — the platform-wide drift (total daily visits, last 3 days
   vs first 3) sets the list length: a weak week (drift < 1.09) yields an
   **empty list** (a no-breakout week scores 1 only for an empty list);
   quiet weeks list 3, normal weeks 8, viral weeks 10. Short confident
   lists avoid diluting the score past the number of breakouts.

The program is fully deterministic, makes no network calls, and runs in
~0.15 s per case.

## Run it locally

```sh
node main.ts examples/input/p01.in /tmp/p01.out
```

(Node 22 or later. Pass the input path and output path as arguments; with
no arguments it reads the single `.in` file under `/input` and writes to
`/output`.)
