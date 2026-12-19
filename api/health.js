export default function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  return res.status(200).json({
    ok: true,
    service: "OP ROYAL JARVIS",
    market_data_provider_key_configured: Boolean(process.env.TWELVE_DATA_API_KEY),
    timestamp: new Date().toISOString()
  });
}
