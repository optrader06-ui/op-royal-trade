# OP ROYAL JARVIS

Mobile-friendly market intelligence dashboard foundation for OP ROYAL.

## Current scope

- Dashboard shell for XAU/USD, BTC/USD, ETH/USD and NIFTY 50 selections.
- Twelve Data REST candles fetched through a server-side Vercel function.
- No API key is stored in browser local storage or shipped in frontend JavaScript.
- Safe WAIT-only strategy display. This foundation does not issue trade signals or place orders.

## Deploy on Vercel

1. Import this GitHub repository into Vercel.
2. Add the environment variable `TWELVE_DATA_API_KEY` in Vercel Project Settings → Environment Variables.
3. Paste your Twelve Data key into Vercel's value field. Do not commit the key or place it in frontend code.
4. Deploy (or redeploy after adding the variable).
5. Open `/api/health` to check the server function and `/api/market?symbol=XAU%2FUSD&interval=5min` to test provider access.

## API endpoints

- `GET /api/health`: deployment health and whether the provider key is configured (never returns the key).
- `GET /api/market?symbol=XAU%2FUSD&interval=5min`: Twelve Data candle proxy.

Allowed symbols and intervals are intentionally restricted in the API function. Confirm symbol support and data entitlements with your Twelve Data plan before relying on the response. REST candle data is not a guaranteed executable live quote.

## Strategy safety

The intended OP ROYAL validation order is:

**Liquidity Sweep → MSS → Displacement → FVG/OB Retest**

No confirmation = **NO TRADE**. The current dashboard is a cloud foundation only; the complete multi-timeframe strategy engine, news filter, Telegram alerts, voice interface and persistent journal are not implemented yet. No broker execution is enabled.

## Secret handling

Configure secrets only in the hosting provider's environment-variable settings. Never commit API keys, bot tokens, passwords or access tokens.

## 24/7 background notifications (Telegram)

The browser notification monitor stops when its tab is closed. This repository includes a GitHub Actions scheduled scanner that runs independently of the browser and sends **liquidity sweep / MSS alerts only** to Telegram. It does not send entry/retest alerts or place trades.

### One-time setup

Add these repository Actions secrets under **Settings → Secrets and variables → Actions → New repository secret**:

- `TWELVE_DATA_API_KEY` — the Twelve Data key already used by the dashboard (add it to GitHub Actions separately; it is not copied from Vercel).
- `TELEGRAM_BOT_TOKEN` — create a bot using Telegram's official @BotFather and paste its token here.
- `TELEGRAM_CHAT_ID` — your Telegram chat ID. Start the bot and send it a message before testing.

Optional repository variable:

- `OP_ROYAL_SYMBOL` — defaults to `XAU/USD`. Only one symbol is scanned per scheduled run to control provider usage.

The workflow runs every five minutes when GitHub's scheduler is operating normally. GitHub may delay scheduled runs; this is not a guaranteed real-time or exchange-grade alert service. Each run requests six Twelve Data intervals per configured symbol. The default three markets therefore use up to 18 candle requests every five minutes. Check your Twelve Data quota; reduce the symbol list if needed. This scanner sends sweep/MSS alerts only and does not validate entry/retest or place trades. Telegram messages are deduplicated using GitHub Actions cache. No browser tab needs to remain open.

After adding all three secrets, open **Actions → OP ROYAL 24x7 Background Alerts → Run workflow** for the first test. A successful run with no detected event will report a scan summary in the job log; a detected event is sent to Telegram.
