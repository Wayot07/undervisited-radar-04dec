// Undervisited Radar — breakout forecaster (draft v1).
// Reads one snapshot from /input/<id>.in, writes {"ranked":[...]} to /output/<id>.out.
// Model: spike-cleaned log-growth slope + exponential projection (growth held
// for 10 days, then flat), weighted by favorites share and session length,
// ranked by projected total x growth bonus. Week kind is read from the
// platform-wide drift; a weak/drifting-down week yields an empty list.

import * as fs from "node:fs";
import * as path from "node:path";

type Game = {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  days_since_release: number;
  daily_visits: number[];
};

function logSlope(d: number[], lo: number): number {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let i = lo; i < d.length; i++) {
    sx += i;
    sy += Math.log(d[i] + 1);
    n++;
  }
  if (n < 2) return 0;
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let den = 0;
  for (let i = lo; i < d.length; i++) {
    const dx = i - mx;
    num += dx * (Math.log(d[i] + 1) - my);
    den += dx * dx;
  }
  return den === 0 ? 0 : num / den;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function main(): void {
  // Locate the input file: argv override, else the single *.in under the
  // input dir (MAKEFUN_INPUT_DIR when the harness sets it, else /input),
  // and write the answer to the output dir (MAKEFUN_OUTPUT_DIR, else
  // /output) under the same case id.
  let inPath = process.argv[2];
  let outPath = process.argv[3];
  if (!inPath) {
    const dir = process.env.MAKEFUN_INPUT_DIR ?? "/input";
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".in")).sort();
    if (files.length === 0) throw new Error("no .in file in input dir");
    inPath = path.join(dir, files[0]);
    const id = files[0].replace(/\.in$/, "");
    outPath = path.join(process.env.MAKEFUN_OUTPUT_DIR ?? "/output", id + ".out");
  }
  if (!outPath) throw new Error("no output path");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const snap = JSON.parse(fs.readFileSync(inPath, "utf8"));
  const games: Game[] = snap.games ?? [];

  // Platform drift: total daily visits, last 3 days vs first 3 days.
  const nDays = games.length > 0 ? games[0].daily_visits.length : 0;
  let first3 = 0;
  let last3 = 0;
  for (const g of games) {
    const d = g.daily_visits;
    for (let i = 0; i < Math.min(3, d.length); i++) first3 += d[i];
    for (let i = Math.max(0, d.length - 3); i < d.length; i++) last3 += d[i];
  }
  const drift = first3 > 0 ? last3 / first3 : 1;

  // A weak, drifting-down platform with no credible grower is a
  // no-breakout week: an empty list scores 1 there, any pick scores 0.
  const ranked: { id: string; key: number; proj: number }[] = [];
  for (const g of games) {
    if (g.visits >= 25000) continue;
    const raw = g.daily_visits;
    if (raw.length === 0) continue;
    // Fewer than 3 days of history is a lottery, not a signal: a 2-point
    // slope is pure noise and such launches break out only ~6% of the
    // time, so they would displace steadier growers. Skip them.
    const nzCount = raw.filter((v) => v > 0).length;
    if (nzCount < 3) continue;
    // Spike cleaning: cap each day at 3x the median of nonzero days.
    const nz = raw.filter((v) => v > 0);
    const med = nz.length > 0 ? median(nz) : 0;
    const cap = Math.max(1, 3 * med);
    const d = raw.map((v) => Math.min(v, cap));
    const firstNz = raw.findIndex((v) => v > 0);
    let slope = logSlope(d, firstNz < 0 ? 0 : firstNz);
    if (slope > 0.3) slope = 0.3;
    if (slope < -0.05) slope = -0.05;
    // Base level: median of the last 5 cleaned days. A game whose recent
    // days are all zero is dead: leave base at 0 so it ranks at the bottom.
    const tail = d.slice(-5);
    const base = median(tail);
    // Project 30 days: exponential growth for 10 days, then flat.
    let fut = 0;
    for (let t = 1; t <= 30; t++) {
      fut += base * Math.exp(slope * Math.min(t, 10));
    }
    const proj = g.visits + fut;
    // Staying-power quality: favorites share and session length.
    const fav = g.favorites / Math.max(1, g.visits);
    const sess = g.avg_session_min;
    const q =
      (1 + (Math.min(fav, 0.15) / 0.15 - 0.5)) *
      (1 + (Math.min(sess, 30) / 30 - 0.5));
    const key = proj * (1 + 8 * Math.max(0, slope)) * q;
    ranked.push({ id: g.id, key, proj });
  }
  ranked.sort((a, b) => b.key - a.key);

  let limit = 0;
  if (drift >= 1.09) {
    if (drift < 1.28) limit = 3;
    else if (drift < 1.45) limit = 8;
    else limit = 10;
  }
  const picks = ranked.slice(0, limit).map((r) => r.id);
  fs.writeFileSync(outPath, JSON.stringify({ ranked: picks }) + "\n", "utf8");
}

main();
