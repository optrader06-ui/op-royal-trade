// OP ROYAL strategy validation v1
// Deterministic candle-based heuristic. Not a guarantee of institutional order flow.
(function () {
  "use strict";

  function body(c) { return Math.abs(c.close - c.open); }
  function isPivotLow(a, i) {
    return i >= 2 && i < a.length - 2 &&
      a[i].low < a[i-1].low && a[i].low < a[i-2].low &&
      a[i].low < a[i+1].low && a[i].low < a[i+2].low;
  }
  function isPivotHigh(a, i) {
    return i >= 2 && i < a.length - 2 &&
      a[i].high > a[i-1].high && a[i].high > a[i-2].high &&
      a[i].high > a[i+1].high && a[i].high > a[i+2].high;
  }
  function fmt(n) { return Number.isFinite(n) ? n.toFixed(2) : "—"; }

  function analyze(candles) {
    const a = Array.isArray(candles) ? candles : [];
    const pending = { verdict: "WAIT", direction: null, entry: null, sl: null,
      tp1: null, tp2: null, tp3: null, rr: null,
      steps: { sweep: "Not confirmed", mss: "Waiting for sweep",
        displacement: "Waiting for MSS", retest: "Waiting for FVG / OB retest" },
      reason: "Insufficient candle history for validation.", details: [] };
    if (a.length < 30) return pending;

    const start = Math.max(2, a.length - 45);
    let best = null;
    for (let i = start; i < a.length - 3; i++) {
      let priorLow = null, priorHigh = null;
      for (let p = Math.max(2, i - 35); p < i; p++) {
        if (isPivotLow(a, p)) priorLow = { price: a[p].low, index: p };
        if (isPivotHigh(a, p)) priorHigh = { price: a[p].high, index: p };
      }
      if (!priorLow || !priorHigh) continue;
      const bullSweep = a[i].low < priorLow.price && a[i].close > priorLow.price;
      const bearSweep = a[i].high > priorHigh.price && a[i].close < priorHigh.price;
      if (!bullSweep && !bearSweep) continue;
      const dir = bullSweep ? "BUY" : "SELL";
      const breakLevel = bullSweep ? priorHigh.price : priorLow.price;
      const sweepExtreme = bullSweep ? a[i].low : a[i].high;
      const maxJ = Math.min(a.length - 1, i + 12);
      for (let j = i + 1; j <= maxJ; j++) {
        const mss = bullSweep ? a[j].close > breakLevel : a[j].close < breakLevel;
        if (!mss) continue;
        const sample = a.slice(Math.max(0, j - 20), j);
        const avgBody = sample.reduce((s,c) => s + body(c), 0) / Math.max(1, sample.length);
        const displacement = body(a[j]) >= avgBody * 1.35 &&
          (bullSweep ? a[j].close > a[j].open : a[j].close < a[j].open);
        if (!displacement) break;
        // Three-candle fair-value gap formed by the displacement candle.
        const fvg = j >= 2 && (bullSweep
          ? a[j].low > a[j-2].high
          : a[j].high < a[j-2].low);
        if (!fvg) break;
        const zoneLow = bullSweep ? a[j-2].high : a[j].high;
        const zoneHigh = bullSweep ? a[j].low : a[j-2].low;
        for (let k = j + 1; k < Math.min(a.length, j + 13); k++) {
          const overlaps = a[k].low <= zoneHigh && a[k].high >= zoneLow;
          const holds = bullSweep ? a[k].close >= zoneLow : a[k].close <= zoneHigh;
          if (!overlaps || !holds) continue;
          const entry = a[k].close;
          const risk = bullSweep ? entry - sweepExtreme : sweepExtreme - entry;
          if (!(risk > 0)) continue;
          best = { dir, i, j, k, breakLevel, sweepExtreme, zoneLow, zoneHigh,
            entry, risk, time: a[k].time };
        }
      }
    }
    if (!best) {
      const last = a[a.length - 1];
      return { ...pending,
        steps: { sweep: "No recent confirmed sweep", mss: "Not confirmed",
          displacement: "Not confirmed", retest: "Not confirmed" },
        reason: "Complete Sweep → MSS → Displacement → FVG retest sequence not found in the latest candle window.",
        lastClose: last.close };
    }
    const sign = best.dir === "BUY" ? 1 : -1;
    return {
      verdict: best.dir, direction: best.dir,
      entry: best.entry, sl: best.sweepExtreme,
      tp1: best.entry + sign * best.risk,
      tp2: best.entry + sign * best.risk * 2,
      tp3: best.entry + sign * best.risk * 3,
      rr: "1:1 / 1:2 / 1:3",
      steps: { sweep: "Confirmed · " + a[best.i].time,
        mss: "Confirmed · " + a[best.j].time,
        displacement: "Confirmed · body ≥ 1.35× prior average",
        retest: "FVG retest confirmed · " + best.time },
      reason: "Rule-based candle heuristic only. FVG retest validated; OB is not independently detected.",
      details: ["Sweep reference: " + fmt(best.breakLevel),
        "FVG zone: " + fmt(best.zoneLow) + " – " + fmt(best.zoneHigh),
        "Targets are 1R / 2R / 3R projections, not confirmed liquidity pools."]
    };
  }

  window.OPRoyalStrategy = { analyze, fmt };
})();