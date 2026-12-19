import "../strategy.js";

const apiKey = process.env.TWELVE_DATA_API_KEY;
const botToken = process.env.TELEGRAM_BOT_TOKEN;
const chatId = process.env.TELEGRAM_CHAT_ID;
const symbol = process.env.OP_ROYAL_SYMBOL || "XAU/USD";
const statePath = process.env.OP_ROYAL_STATE_FILE || ".alert-state/seen.json";
const intervals = ["1day", "4h", "1h", "15min", "5min", "1min"];

if (!apiKey || !botToken || !chatId) {
  throw new Error("Missing required GitHub Actions secrets: TWELVE_DATA_API_KEY, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID.");
}
if (!globalThis.OPRoyalStrategy) throw new Error("OP ROYAL strategy engine did not load.");

const fs = await import("node:fs/promises");
let seen = {};
try { seen = JSON.parse(await fs.readFile(statePath, "utf8")); } catch { seen = {}; }

async function candles(interval) {
  const url = new URL("https://api.twelvedata.com/time_series");
  url.search = new URLSearchParams({
    symbol, interval, outputsize: "120", timezone: "UTC", apikey: apiKey
  }).toString();
  const response = await fetch(url, { headers: { Accept: "application/json" } });
  const payload = await response.json();
  if (!response.ok || payload.status === "error" || !Array.isArray(payload.values)) {
    throw new Error(`${interval} feed failed: ${payload.message || response.status}`);
  }
  return payload.values.slice().reverse().map(c => ({
    time: c.datetime, open: Number(c.open), high: Number(c.high),
    low: Number(c.low), close: Number(c.close),
    volume: c.volume == null ? null : Number(c.volume)
  })).filter(c => [c.open,c.high,c.low,c.close].every(Number.isFinite));
}

const frames = {};
for (const interval of intervals) frames[interval] = await candles(interval);
frames["30min"] = globalThis.OPRoyalStrategy.aggregateThirtyMinute(frames["15min"]);
const events = globalThis.OPRoyalStrategy.scanNotifications({ frames });
const fresh = events.filter(event => !seen[event.key]);

function formatCandleTime(value, timeZone) {
  const iso = /^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}:\\d{2}$/.test(value)
    ? value.replace(" ", "T") + "Z" : value;
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone, day: "2-digit", month: "short", year: "numeric",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true
  }).format(date);
}

for (const event of fresh) {
  const text = [
    "👑 OP ROYAL JARVIS · BACKGROUND ALERT",
    symbol,
    event.title,
    event.body,
    "Timeframe: " + event.tf,\n    "Sweep / MSS candle time (IST): " + formatCandleTime(event.time, "Asia/Kolkata") + " IST",\n    "Candle time (UTC): " + formatCandleTime(event.time, "UTC") + " UTC",
    "Rule: closed-candle OHLC pattern; verify chart manually.",
    "No entry/retest signal. Analysis only."
  ].join("\n");
  const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text })
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error("Telegram delivery failed: " + (result.description || response.status));
  seen[event.key] = Date.now();
}

const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
seen = Object.fromEntries(Object.entries(seen).filter(([, timestamp]) => Number(timestamp) >= cutoff));
await fs.mkdir(".alert-state", { recursive: true });
await fs.writeFile(statePath, JSON.stringify(seen, null, 2) + "\n");
console.log(`Scanned ${symbol}: ${events.length} events, ${fresh.length} new Telegram alerts.`);
