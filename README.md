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
