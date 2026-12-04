// Undervisited Radar — breakout forecaster.
//
// Reads one Roblox snapshot (/input/<id>.in, or $MAKEFUN_INPUT_DIR) and
// writes {"ranked": [...]} to /output/<id>.out (or $MAKEFUN_OUTPUT_DIR).
// Picks the eligible games (< 25,000 visits) most likely to pass 100,000
// visits within 30 days. Pure offline, deterministic, no network.

import * as fs from "node:fs";
import * as path from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR || "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const ELIGIBLE_MAX = 25000;
const BREAKOUT = 100000;
const HORIZON_DAYS = 30;
const GROWTH_DAYS = 10; // exponential growth then flat
const MIN_HISTORY = 3; // need at least 3 nonzero days for a real slope
const SPIKE_CAP = 3; // cap a day at 3x the median nonzero day
const PROJECTION_FLOOR = 70000; // keep games plausibly near 100k, not only past it
const YOUNG_DAYS = 4; // launches with this few days of history or fewer
const DECAY_RATIO = 0.5; // last day below half the recent peak = spike burst

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  if (n === 0) return 0;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

// Two fade checks that a plain slope misses. A young launch whose most
// recent day already fell is fading, not launching — with only a few days
// of history that one day is most of the evidence. And a game whose last
// day sits far below its recent peak just had a spike burst: the spike
// cap leaves capped days behind that still fake a rising slope.
function isFading(daily: number[]): boolean {
  const nz = daily.filter((v) => v > 0);
  if (nz.length <= YOUNG_DAYS && daily[daily.length - 1] < nz[nz.length - 2]) {
    return true;
  }
  const recent = daily.slice(-7);
  const peak = Math.max(...recent);
  return peak > 0 && daily[daily.length - 1] < DECAY_RATIO * peak;
}

// Log-linear slope of daily visits over the days that have visits.
// Returns null when there is not enough history to trust.
function logSlope(daily: number[]): number | null {
  const nz = daily.filter((v) => v > 0);
  if (nz.length < MIN_HISTORY) return null;
  const med = median(nz);
  const cap = SPIKE_CAP * Math.max(1, med);
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < daily.length; i++) {
    const v = Math.min(daily[i], cap);
    if (v > 0) pts.push([i, Math.log(v)]);
  }
  if (pts.length < MIN_HISTORY) return null;
  const n = pts.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pts) {
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  if (denom === 0) return 0;
  const slope = (n * sxy - sx * sy) / denom;
  return Math.max(-0.05, Math.min(0.30, slope));
}

// Whole-platform drift: log-linear slope of total daily visits.
function platformDrift(games: any[]): number {
  const days = games[0]?.daily_visits?.length ?? 14;
  const totals: number[] = new Array(days).fill(0);
  for (const g of games) {
    const d = g.daily_visits || [];
    for (let i = 0; i < days && i < d.length; i++) totals[i] += d[i] || 0;
  }
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < totals.length; i++) {
    if (totals[i] > 0) pts.push([i, Math.log(totals[i])]);
  }
  if (pts.length < 3) return 0;
  const n = pts.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of pts) {
    sx += x; sy += y; sxx += x * x; sxy += x * y;
  }
  const denom = n * sxx - sx * sx;
  return denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
}

function scoreGame(g: any, slope: number): number {
  const daily = g.daily_visits as number[];
  const nz = daily.filter((v) => v > 0);
  const med = median(nz);
  const cap = SPIKE_CAP * Math.max(1, med);
  // Anchor on the recent level: median of the last 3 nonzero cleaned days.
  const recent: number[] = [];
  for (let i = daily.length - 1; i >= 0 && recent.length < 3; i--) {
    if (daily[i] > 0) recent.push(Math.min(daily[i], cap));
  }
  const base = median(recent);
  if (base <= 0) return 0;

  // 30-day projection: exponential growth for GROWTH_DAYS, then flat.
  let future = 0;
  for (let t = 1; t <= HORIZON_DAYS; t++) {
    future += base * Math.exp(slope * Math.min(t, GROWTH_DAYS));
  }
  const projected = (g.visits as number) + future;
  if (projected < PROJECTION_FLOOR) return 0;

  // Staying power: favorites share and session length, both noisy signals.
  const favShare = (g.favorites as number) / Math.max(1, g.visits as number);
  const favW = 0.6 + Math.min(0.8, favShare * 6);
  const sessW = 0.8 + Math.min(0.5, (g.avg_session_min as number) / 25);
  // Saturating margin: a game far past 100k is no more likely to break
  // out than one just past it, so huge projections must not dominate.
  return (1 + 8 * slope) * favW * sessW * Math.min(1, projected / BREAKOUT);
}

function main(): void {
  const inFiles = fs
    .readdirSync(INPUT_DIR)
    .filter((f) => f.endsWith(".in"))
    .sort();
  if (inFiles.length === 0) throw new Error("no .in file in " + INPUT_DIR);
  const inName = inFiles[0];
  const id = inName.replace(/\.in$/, "");
  const snap = JSON.parse(
    fs.readFileSync(path.join(INPUT_DIR, inName), "utf8"),
  );
  const games: any[] = snap.games || [];

  const drift = platformDrift(games);

  // List length follows the platform: weak drift means a no-breakout
  // week, where any pick scores 0 and an empty list scores 1.
  let maxPicks: number;
  if (drift < 0.004) maxPicks = 0;
  else if (drift < 0.018) maxPicks = 3;
  else if (drift < 0.045) maxPicks = 8;
  else maxPicks = 10;

  const scored: Array<{ id: string; s: number }> = [];
  for (const g of games) {
    if ((g.visits as number) >= ELIGIBLE_MAX) continue;
    if (isFading(g.daily_visits as number[])) continue;
    const slope = logSlope(g.daily_visits as number[]);
    if (slope === null || slope <= 0) continue;
    const s = scoreGame(g, slope);
    if (s > 0) scored.push({ id: g.id as string, s });
  }
  scored.sort((a, b) => b.s - a.s || (a.id < b.id ? -1 : 1));

  // Never pad a short confident list with weak guesses.
  const ranked = scored.slice(0, maxPicks).map((x) => x.id);

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(OUTPUT_DIR, id + ".out"),
    JSON.stringify({ ranked }) + "\n",
    "utf8",
  );
}

main();
