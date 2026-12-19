import "../strategy.js";

const apiKey = process.env.TWELVE_DATA_API_KEY;
const botToken = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;
const symbols = (process.env.OP_ROYAL_SYMBOLS || process.env.OP_ROYAL_SYMBOL || "XAU/USD,BTC/USD,ETH/USD")
  .split(",").map(value => value.trim()).filter(Boolean);
const statePath = process.env.OP_ROYAL_STATE_FILE || ".alert-state/seen.json";
const intervals = ["1day", "4h", "1h", "15min", "5min", "1min"];

if (!apiKey || !botToken || !chatId) {
  throw new Error("Missing required GitHub Actions secrets: TWELVE_DATA_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.");
}
if (!globalThis.OPRoyalStrategy) throw new Error("OP ROYAL strategy engine did not load.");

const fs = await import("node:fs/promises");
let seen = {};
try { seen = JSON.parse(await fs.readFile(statePath, "utf8")); } catch { seen = {}; }

function formatCandleTime(value, timeZone) {
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
    ? value.replace(" ", "T") + "Z" : value;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone, day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true
  }).format(date);
}

let lastApiRequestAt = 0;
const apiRequestGapMs = 16000; // Conservative pacing: about 4 requests/minute.

async function candles(symbol, interval) {
  const waitMs = Math.max(0, apiRequestGapMs - (Date.now() - lastApiRequestAt));
  if (waitMs > 0) await new Promise(resolve => setTimeout(resolve, waitMs));
  lastApiRequestAt = Date.now();
  const url = new URL("https://api.twelvedata.com/time_series");
  url.search = new URLSearchParams({
    symbol, interval, outputsize: "120", timezone: "UTC", apikey: apiKey
  }).toString();
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  const payload = await response.json();
  if (!response.ok || payload.status === "error" || !Array.isArray(payload.values)) {
    throw new Error(`${symbol} ${interval} feed failed: ${payload.message || response.status}`);
  }
  return payload.values.slice().reverse().map(c => ({
    time: c.datetime, open: Number(c.open), high: Number(c.high),
    low: Number(c.low), close: Number(c.close),
    volume: c.volume == null ? null : Number(c.volume)
  })).filter(c => [c.open,c.high,c.low,c.close].every(Number.isFinite));
}

let totalEvents = 0;
let totalFresh = 0;
let scannedSymbols = 0;
const symbolErrors = [];

for (const symbol of symbols) {
  try {
    const frames = {};
    for (const interval of intervals) frames[interval] = await candles(symbol, interval);
    frames["30min"] = globalThis.OPRoyalStrategy.aggregateThirtyMinute(frames["15min"]);
    const events = globalThis.OPRoyalStrategy.scanNotifications({ frames });
    const fresh = events.filter(event => !seen[symbol + "|" + event.key]);
    totalEvents += events.length;
    totalFresh += fresh.length;

    for (const event of fresh) {
      const message = [
        `👑 OP ROYAL JARVIS · ${symbol} · ${event.tf} ${event.title}`,
        "Market: " + symbol,
        event.title,
        event.body,
        "Timeframe: " + event.tf,
        "Candle time (IST): " + formatCandleTime(event.time, "Asia/Kolkata") + " IST",
        "Candle time (UTC): " + formatCandleTime(event.time, "UTC") + " UTC",
        "Rule: closed-candle OHLC pattern; verify chart manually.",
        "Sweep / MSS alert only. No entry or retest signal."
      ].join("\n");
      const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: chatId, text: message })
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error("Telegram delivery failed: " + (result.description || response.status));
      }
      seen[symbol + "|" + event.key] = Date.now();
    }
    scannedSymbols++;
    console.log(`Scanned ${symbol}: ${events.length} events, ${fresh.length} new alerts.`);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    symbolErrors.push(`${symbol}: ${detail}`);
    console.error(`Market scan failed for ${symbol}; continuing with remaining symbols. ${detail}`);
  }
}

const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
seen = Object.fromEntries(Object.entries(seen).filter(([, timestamp]) => Number(timestamp) >= cutoff));
await fs.mkdir(".alert-state", { recursive: true });
await fs.writeFile(statePath, JSON.stringify(seen, null, 2) + "\n");
console.log(`Multi-market scan finished: ${scannedSymbols}/${symbols.length} symbols scanned, ${totalEvents} events, ${totalFresh} new Telegram alerts.`);
if (symbolErrors.length) console.warn("Partial scan; failed markets: " + symbolErrors.join(" | "));
