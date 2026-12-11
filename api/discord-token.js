// Server-side Discord Embedded App SDK authorization-code exchange.
// DISCORD_CLIENT_SECRET must never be sent to browser/Activity code.
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientId = String(process.env.DISCORD_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.DISCORD_CLIENT_SECRET || '');
  if (!/^[0-9]{16,22}$/.test(clientId) || !clientSecret) {
    return res.status(503).json({ error: 'Discord Activity is not configured on this deployment.' });
  }

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  if (!code || code.length > 4096) {
    return res.status(400).json({ error: 'A valid Discord authorization code is required.' });
  }

  try {
    const form = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code
    });
    const upstream = await fetch('https://discord.com/api/v10/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form
    });
    const result = await upstream.json().catch(() => ({}));
    if (!upstream.ok || !result.access_token) {
      return res.status(401).json({ error: 'Discord authorization could not be completed.' });
    }
    return res.status(200).json({
      access_token: result.access_token,
      token_type: result.token_type || 'Bearer',
      expires_in: Number(result.expires_in) || 0
    });
  } catch (error) {
    return res.status(502).json({ error: 'Discord token exchange is temporarily unavailable.' });
  }
};
