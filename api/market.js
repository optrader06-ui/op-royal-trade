// Vercel serverless function: Twelve Data REST proxy.
// Configure TWELVE_DATA_API_KEY in Vercel Project Settings -> Environment Variables.
const ALLOWED_SYMBOLS = new Set(["XAU/USD", "BTC/USD", "ETH/USD", "NIFTY 50"]);
const ALLOWED_INTERVALS = new Set(["1min", "5min", "15min", "1h", "4h", "1day"]);

export default async function handler(req, res) {
  // Cache successful candle responses at the Vercel edge to reduce Twelve Data credits.
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const key = process.env.TWELVE_DATA_API_KEY;
  if (!key) {
    return res.status(503).json({
      error: "Market data is not configured",
      data_status: "UNAVAILABLE",
      hint: "Add TWELVE_DATA_API_KEY to the deployment environment."
    });
  }

  const symbol = String(req.query.symbol || "XAU/USD");
  const interval = String(req.query.interval || "5min");
  if (!ALLOWED_SYMBOLS.has(symbol) || !ALLOWED_INTERVALS.has(interval)) {
    return res.status(400).json({ error: "Unsupported symbol or interval" });
  }

  try {
    const url = new URL("https://api.twelvedata.com/time_series");
    url.search = new URLSearchParams({
      symbol,
      interval,
      outputsize: "120",
      timezone: "UTC",
      apikey: key
    }).toString();

    const upstream = await fetch(url, { headers: { Accept: "application/json" } });
    const payload = await upstream.json();

    const providerMessage = String(payload.message || payload.code || "");
    const rateLimited = upstream.status === 429 ||
      /credits for the current minute|rate.?limit|too many requests|api credits/i.test(providerMessage);
    if (rateLimited) {
      res.setHeader("Retry-After", "60");
      return res.status(429).json({
        error: providerMessage || "Twelve Data rate limit reached. Retry after 60 seconds.",
        data_status: "RATE_LIMITED"
      });
    }

    if (!upstream.ok || payload.status === "error" || !Array.isArray(payload.values)) {
      return res.status(502).json({
        error: payload.message || "Market data provider returned an invalid response",
        data_status: "UNAVAILABLE"
      });
    }

    const candles = payload.values.slice().reverse().map((c) => ({
      time: c.datetime,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: c.volume == null ? null : Number(c.volume)
    })).filter((c) =>
      [c.open, c.high, c.low, c.close].every(Number.isFinite)
    );

    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=30");
    return res.status(200).json({
      symbol,
      interval,
      provider: "Twelve Data",
      data_status: "PROVIDER_REST",
      retrieved_at: new Date().toISOString(),
      candles
    });
  } catch {
    return res.status(502).json({
      error: "Unable to reach the market data provider",
      data_status: "UNAVAILABLE"
    });
  }
}
